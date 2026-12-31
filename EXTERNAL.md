# External Services Architecture

This document describes the current architecture for integrating EthicApp with
external AI services. The goal is to let a teacher enable services per design
phase, dispatch lifecycle or activity events to those services, and receive
processing results back into EthicApp.

For the adapter developer contract, including the shared AI Additions client and
Keycloak authentication flow, see:

```text
ethicapp/backend/external-services/README.md
```

## Scope

The integration currently lives in the legacy `ethicapp/` application and is
focused on teacher-authored designs and activity execution. EthicApp now owns
outbound authentication to `ethicapp-ai-additions` through a shared Keycloak
client-credentials client, so individual adapters should not negotiate tokens on
their own.

The architecture provides Bearer-token authentication for inbound callbacks
from AI Additions services through a Keycloak-issued JWT validated against the
shared realm JWKS. Durable result storage, retry queues, and a stable public
contract for third-party providers outside the repository-owned AI Additions
facade are still not implemented.

## Backend Architecture

External services are registered through a single adapter catalog, shipped
as code (#812):

```text
ethicapp/backend/external-services/manifest.json
```

Each manifest entry declares:

- `id`: stable external service identifier.
- `description`: teacher-facing description.
- `adapter`: ESM module path relative to the manifest.
- `hooks`: hook names supported by the service.
- `scopes`: where the service operates: `case`, `design`, `response` or
  `chat`. Screens list services by scope, and the management console groups
  the adapters of each AI Additions service by scope.
- `ui`: `{ component }`, the EthicApp component that will show the service's
  analysis in the case view.
- `requires`: the AI Additions services the adapter talks to (`polyadic-agent`,
  `argumentation-tutor`, `case-analyst`). Mandatory; the AI service policy
  allows an adapter only when it allows all of them and does not switch the
  adapter itself off.
- `development`: `true` for the mock adapters, which require no AI Additions
  service (`requires: []`) and register only with
  `EXTERNAL_SERVICES_DEVELOPMENT_ADAPTERS=true`.
- `descriptor`: `{ path }`, the capability descriptor that the AI service
  publishes (`GET <path>` under the AI Additions connection's `base_url`). Its id is the one
  service in `requires`, mapped to the catalog `id` instead of renamed.
- `produces` and `consumes`: the design analyses the adapter produces or needs
  (`[{ documentSchema, unit }]`, unit `question`, #863). A case-scoped adapter
  also declares under `produces` the one document its case analysis holds,
  with unit `case` (#1220), so a service's case input can find it; see "Case
  inputs from case analyses".

There is no `enabled`: the catalog lists adapters, and whether one may be used
is decided at dispatch by the AI service policy gate
(`effectiveServiceIds()` in the registry, #815). A production adapter is usable
when the policy version in force allows every service in its `requires`, does
not list the adapter in its `disabled_adapter_ids` (#864, V26), and a valid AI
Additions connection is stored. Session hooks follow the version the session
was pinned to at launch; case and design hooks, the teacher listings and
callbacks follow the current version. Switching an adapter off in a new
version therefore never affects a running activity's session hooks. Development adapters are usable whenever
they are registered. See `ethicapp/backend/external-services/README.md`,
"Usability".

Hook names are standardized as kebab-case identifiers. New adapters should use
names such as `phase-started`, `phase-ended`, `activity-started`,
`activity-finished`, `chat-message-received`, `student-response-submitted`, and
`callback-received`.

Adapters are ESM modules that export `register(...)`. During startup,
`externalServicesRegistry.initialize()` validates the catalog, imports every
production adapter (and the development ones when enabled), and lets it
subscribe to hooks. Registering makes no outbound call.

The current register contract is:

```js
export async function register({
  service,
  subscribe,
  publishStudentResult,
  publishGroupChatMessage,
  aiAdditionsClient,
  caseAnalyses
}) {
  // Subscribe to hooks here.
}
```

The `aiAdditionsClient` parameter is the only place adapters should obtain
Keycloak-protected access to AI Additions.

Adapters may also export `getUiTranslations()`, which returns the texts
teachers read about the service: a label, a description and a case-view tab
title in `es_CL` and `en_US`. The service owns those texts and the adapter
obtains them. See "UI translations" in
`ethicapp/backend/external-services/README.md`.

Case-scoped adapters record their results through `caseAnalyses`
(`markProcessing`, `complete` and `fail`, bound to their service) and may export
`validateCaseAnalysisDocument()` to accept teacher edits. See "Case Analyses"
in the same README.

Current registry implementation:

```text
ethicapp/backend/services/external-services.service.js
```

Inbound callback authentication middleware:

```text
ethicapp/backend/middleware/external-services-callback-auth.middleware.js
```

Keycloak JWT validation helper:

```text
ethicapp/backend/helpers/keycloak-jwt.helper.js
```

Current mock adapter:

```text
ethicapp/backend/external-services/adapters/mock-ai-response-review.adapter.js
```

Current mock chat agent adapter:

```text
ethicapp/backend/external-services/adapters/mock-chat-agent.adapter.js
```

Current Argumentation Tutor adapter:

```text
ethicapp/backend/external-services/adapters/ats-feedback.adapter.js
```

It creates one tutor session per EthicApp session, phase and question, on the
first student response to the question (#850). From the cutover the question
is an item instance (`itemInstanceId` and `itemKey` in the
`student-response-submitted` context), at its revision (`itemRevision`, so a
text correction opens a new session with the corrected text, #1431), and the tutor echoes the
`client_context` it receives in its callbacks (see "Hook contexts v2"). A session runs in the enhanced
mode, with the case's evidence inventory and the question's claim typology as
`case_context`, when both are available, and otherwise in the basic mode; the
mode and its reason are recorded and shown to teachers (#865, see "The tutor's
modes" in `ethicapp/backend/external-services/README.md`). When the phase
configures `llm_tier` (`context.serviceConfiguration`, #734), the creation
request sends it (#736);
otherwise the tutor uses its default tier. The same holds for
`evaluation_rubric` (#1214): a phase that stores `v12` gets the v12 rubric,
any other phase the tutor's default, v19 (see "The tutor's rubrics" in
`ethicapp/backend/external-services/README.md`). The deprecated `model` is not sent.
The tutor's `llm_tier`, resolved `model`, `warnings` and `degraded` come back
in the `student-response-submitted` handler's result as `sessionCreation`. If
the tutor rejects the configured settings (400), the session is created with its
defaults and reported with `configurationRejected: true`.

Its `callback-received` handler publishes the tutor's feedback to the student
with the id of the stored callback as `resultId` (#1126). Its
`student-results-reading` handler rebuilds that feedback from the stored
callbacks when the student loads the activity (see "Student results
reading").

Current Polyadic Agents bridge adapter:

```text
ethicapp/backend/external-services/adapters/polyadic-bridge.adapter.js
```

Shared AI Additions client:

```text
ethicapp/backend/services/ai-additions-client.service.js
```

## AI Additions and Keycloak

Repository-owned AI services are expected to be reached through the
`ethicapp-ai-additions` facade, not through individual service container ports.
Keycloak is exposed by that facade under the `/keycloak` prefix.

Where the facade is comes from the **AI Additions connection** stored in the
database (`ai_additions_connection`), edited by operators in the management
console (#817), not from environment variables (#814). The connection holds
`base_url` and an optional `keycloak_public_url`. From it EthicApp derives:

- the token endpoint,
  `base_url/keycloak/realms/<realm>/protocol/openid-connect/token`;
- the JWKS URL for callbacks,
  `base_url/keycloak/realms/<realm>/protocol/openid-connect/certs`;
- the callback issuer it expects,
  `<keycloak_public_url or base_url/keycloak>/realms/<realm>`;
- each service API, `base_url` plus the adapter's normalized facade path, for
  example `/argumentation-tutor/api/v2` or `/polyadic-agent/api`.

Keycloak is always reached through `base_url`, because the public Keycloak URL
may not be reachable from inside the EthicApp container; `keycloak_public_url`
only sets the expected issuer. **Without a connection EthicApp makes no AI
call**: every call fails with `not_configured` before any request is sent.

The remaining `AI_ADDITIONS_*` variables are:

- `AI_ADDITIONS_KEYCLOAK_REALM`, defaulting to `ethicapp-ai-additions`;
- `AI_ADDITIONS_KEYCLOAK_CLIENT_ID` and `AI_ADDITIONS_KEYCLOAK_CLIENT_SECRET`,
  the confidential client used by EthicApp (deployment secrets);
- `AI_ADDITIONS_KEYCLOAK_SCOPE` and `AI_ADDITIONS_HTTP_TIMEOUT_MS`;
- `AI_ADDITIONS_POLYADIC_AGENTS_AUTHENTICATED` and
  `AI_ADDITIONS_POLYADIC_AGENTS_PIPELINE_TYPE`.

Operators configure the connection, and the AI service policy that decides
which services may be used and which of their adapters are switched off, on
the management console's AI services page;
`INSTALL.md` ("AI Services (AI Additions)") covers the installation scenarios
and the local development setup.

The shared client obtains and caches client-credentials tokens, attaches Bearer
authorization headers, and retries once after a `401`. Adapter code should focus
on translating EthicApp hook context into service-specific requests.

### Internal endpoints for the management console

The management console holds no AI Additions credentials. Its AI services page
(#817) reads the AI Additions catalog and tests a connection through two
ethicapp endpoints (#816, `controllers/admin/ai-services.js`), and its user
page reads and retries the AI Additions erasure requests of a forgotten
account through two more (#876, `controllers/admin/user-erasure.js`). Like the
impersonation start endpoint, they are reached over the internal network only:
NGINX answers `404` for `/api/admin/` at the edge in any letter case
(`location ^~ /api/admin/` plus `location ~* ^/api/admin/`), except the exact
`/api/admin/impersonation/stop`. `npm run test:nginx-config` and
`npm run test:nginx-edge` check this. The ethicapp routers for `/api/admin/` are
case-sensitive, so no other spelling reaches a handler. The endpoints require a
session with role `S` (the console forwards the operator's cookie and identity
headers); other roles get `403`.

- `GET /api/admin/ai-services/catalog?locale=es_CL|en_US` reads
  `GET <base_url>/catalog/v1/services` with
  `Accept-Language: es-CL` or `en-US`. It reads the stored connection from the
  database on every call, bypassing the client's 5 s connection cache, and binds
  the token and the catalog request to that snapshot. A catalog requested right
  after the console saves or removes the connection therefore describes the new
  one. It answers
  `{ ok: true, contractVersion, locale, services: [{ id, name, description, usesLlm, status, available, adapters }] }`,
  where `adapters` lists the non-development adapters of the catalog in
  `manifest.json` whose `requires` include the service, as
  `{ id, scopes, label, description }`. `scopes` comes from the manifest;
  `label` and `description` are the adapter's `getUiTranslations()` texts in
  the requested locale (#864). When an adapter gives none, `label` is `null`
  and `description` is the manifest's. The console groups the adapters by
  scope (case analyses, design analyses, responses, chat) and offers a switch
  for each, so it shows, for example, that Case Analyst runs three case
  analyses and one design analysis (the claim typology).
- `POST /api/admin/ai-services/connection-test` with
  `{ baseUrl, keycloakPublicUrl? }` obtains a token, checks its issuer and
  reads the catalog against those URLs without saving them, with its own token
  cache. It answers
  `{ ok, token: { ok, error? }, issuer: { ok, error?, skipped?, expected, actual? }, catalog: { ok, error?, skipped? }, serviceCount }`;
  `ok` is `true` only when all three steps pass. `issuer.skipped` and
  `catalog.skipped` are `true` when no token was obtained. Both URLs must
  follow the console's connection URL rule (`isValidAiAdditionsUrl`, #834):
  `http(s)://<authority>[/<path>]`, with no userinfo, query, fragment,
  backslash, whitespace or `.`/`..` segment, a valid host and port, and at
  most 2048 characters; anything else gets `400`. The same rule decides
  whether a stored connection is usable.
- `GET /api/admin/user-erasure/users/:id` lists the AI Additions erasure
  requests of an account (`user_erasure_requests`, V31), one per service, and
  summarizes the deletion of the upload files it freed
  (`upload_deletion_requests`, V32, #877):
  `{ ok: true, userId, requests: [{ serviceId, status, attempts, nextAttemptAt, lastAttemptAt, lastError, requestedAt, completedAt }], uploadDeletions: { total, pending, retrying, done, skipped, failed, lastError } }`.
  `status` is `pending`, `done` or `failed`; `lastError` is an upper-case
  code. An account that was never forgotten has `requests: []` and a zero
  `uploadDeletions.total`. Students and teachers (#877) get the same
  requests: a forgotten teacher's chat messages may have reached Polyadic.
- `POST /api/admin/user-erasure/users/:id/retry` sets every request and file
  deletion of the account that is not complete back to `pending`, due now and
  with a fresh backoff, attempts them at once, and answers like the status
  endpoint plus `retried`, how many it reset. An invalid id gets `400`.

The issuer step (#834) catches a wrong Keycloak public URL before it is saved.
Tokens are always requested through `base_url`, so the token step succeeds
even when `keycloakPublicUrl` is wrong; the mistake would only show later, when
every AI Additions callback fails verification. Keycloak writes its public
hostname (`KC_HOSTNAME`, AI Additions' `KEYCLOAK_PUBLIC_URL`) into `iss`,
whatever host the token was requested through. The step:

- decodes the token's payload without verifying it (the token comes straight
  from the Keycloak the test just called) and reads `iss`;
- compares it with `expected`, the issuer callbacks are verified against:
  `<keycloakPublicUrl or baseUrl/keycloak>/realms/<realm>`, derived by the
  same code as the callback verification (`getEndpoints().issuer`);
- compares exactly, letter case included, after removing a single trailing
  slash from each side. Keycloak issuers have no trailing slash, and neither
  has `expected`, so the tolerance only covers a hand-typed slash;
- answers `issuer_mismatch` with `expected` and `actual` when they differ, or
  `invalid_response` (with `expected` only) when the token is not a JWT or its
  payload has no `iss` that is an `http(s)` URL of at most 2048 characters.

The catalog step still runs after an issuer failure, since the two are
independent. Only `expected` and `actual` (the `iss` URL) leave the step: the
token and its other claims are never returned or logged. On a mismatch, the
management console shows both issuers and suggests the Keycloak public URL that
matches the token: `actual` without its `/realms/<realm>` suffix. When the
realm itself differs (`AI_ADDITIONS_KEYCLOAK_REALM`), it says that no Keycloak
public URL fixes it. A console talking to an ethicapp without the issuer step
shows the token and catalog steps only.

Failures are typed results with status `200`:

| Code | Cause |
| --- | --- |
| `not_configured` | No stored connection (catalog only); no request is sent. |
| `credentials_missing` | `AI_ADDITIONS_KEYCLOAK_CLIENT_ID` or `AI_ADDITIONS_KEYCLOAK_CLIENT_SECRET` is empty or unset in EthicApp's environment (catalog, and the token step of the test); no request is sent. |
| `unreachable` | Network error, DNS failure, timeout, or a `502`/`503`/`504` from the gateway. |
| `unauthorized` | `401`/`403` from the token endpoint or the catalog. |
| `invalid_response` | Any other status, a non-JSON body, a token response without `access_token`, a token that is not a JWT with an `http(s)` `iss` (issuer step), or a catalog outside contract version `1`. |
| `issuer_mismatch` | Issuer step only: the token's `iss` differs from the expected issuer. |

Each step answers within the console's timeouts (12 s for the catalog; 8 s for
the token and 8 s for the catalog in the test). Neither route logs tokens,
secrets or response bodies: a failure is logged as its code, plus the HTTP
status or the error class.

The Polyadic Agents bridge calls `base_url/polyadic-agent/api` and creates one
Polyadic REST room per EthicApp chat room (`chat_rooms`, one per phase and
group), named `ethicapp-r<chatRoomId>` (#1376). On `phase-started` it opens a
room for each open chat room of the phase; a chat message whose room it has
not created yet creates it. The room's topic is the case text followed by the
texts of the phase's context items (`contextItemKeys`, read from the phase's
`item_instances` by key; "Central question:" for one item, a list for
several; see "Hook contexts v2"). When it creates a room's session (#735) it
sends:

- the phase's configured settings (`context.serviceConfiguration`, #734), such
  as `pipeline_type`, `llm_tier` or `agent_nickname`, and the deprecated
  `session_duration_seconds` that older designs store;
- for settings the phase does not configure, EthicApp's defaults: the pipeline
  from `AI_ADDITIONS_POLYADIC_AGENTS_PIPELINE_TYPE` (default
  `abogado-del-diablo`), and the `locale` (`es-CL` or `en-US`) from the design
  language. The deprecated `idioma` is no longer sent;
- for a timed phase, the phase clock as the session input `phase_clock`
  (#1178, see "Polyadic phase clock" below);
- when the room's configuration requires them, the case inputs Polyadic's
  descriptor declares, such as the `discussion_topics` of a `contentCoverage`
  room (#1221, see "Polyadic discussion topics" below). Other rooms get no
  such key.

Anything still unset takes Polyadic's defaults. `agent_nickname` is sent only
when the phase configures it (#1026, epic #1025): without it, Polyadic names
the guide by the room's locale, `agente` in `es-CL` and `agent` in `en-US`, and
students address it with `@agente` or `@agent`. Polyadic reports the name each
room shows for an agent as the `display_name` of every callback evaluation,
which the bridge publishes as the message's author (see "Chat-agent
identity" below). Polyadic's `warnings` and
`degraded` flags come back per room in the `phase-started` job result
(`payload.rooms`). If Polyadic rejects the configured settings (400, a value a
newer rule no longer accepts), the room is created again with EthicApp's
defaults and reported with `configurationRejected: true`. That retry never
runs for a configuration that requires a case input, nor for a 400 that names
one: without its settings the room would run another mode (#1221).

Each room also gets a room job (#833): a long-lived job for that room whose id
EthicApp sends as the top-level `ethicapp_room_correlation_id` of
`POST /rooms/:room/sessions`. Polyadic uses it as the `correlationId` of the
room's proactive callbacks (session start, timer ticks and milestones,
inactivity, window events), so each of them is matched to that room's job,
deduplicated by its `eventId`, and refused (`409`) once the phase has ended.
When Polyadic echoes the id in its response the room is bound, and a callback
without a job that names it is refused (`409`); an older Polyadic does not echo
it, and its rooms keep the verified-destination rule. A room created again
(lazily, for example after a restart) gets a new id that supersedes the old
one. See `ethicapp/backend/external-services/README.md`, "Room jobs".

A creation request that gets no answer leaves its outcome unknown (#1227):
the client timed out (`AI_ADDITIONS_HTTP_TIMEOUT_MS`, 12 s by default) or the
connection failed before a status arrived, and Polyadic may have created the
room after EthicApp stopped waiting. The bridge then sends the same request
once more, with the same room job and the phase clock read again:

| Resend's answer | Outcome |
| --- | --- |
| `created`, or `ya_inicializado` echoing the id (a room the first request created) | The room job opens, bound; the room is reported as created |
| `ya_inicializado` without the id | The room job opens unbound, as for any such answer |
| An HTTP status (400 included) | Handled as the same answer to the first request is: the retry without configured settings, or a failure with `case_input_rejected`, `configuration_rejected` or `session_creation_failed` |
| No answer again | The room fails with `session_creation_timed_out` |

The retry without configured settings follows only an answered 400, never a
timeout, and its own request gets the same single resend. Answers with an
HTTP status, and EthicApp's own errors before any answer (no connection, no
credentials), are handled as before, without a resend. A room the resend
finds running reports no `warnings`: `ya_inicializado` carries none. Each
request keeps the client's timeout: the resend reaches a room Polyadic
registered before generating its welcome, so it answers without the model,
and an unreachable Polyadic already holds the phase start for two timeouts
per room, as its rooms are created one after another. Tests:
`external-services/adapters/__tests__/polyadic-bridge-creation-timeout.adapter.node-test.mjs`.

Polyadic callbacks target the unified callback endpoint:

```text
POST /external-services/callbacks
```

with `"serviceId": "polyadic-devils-advocate"` in the body. The callback payload
is expected to contain `{ "room": "ethicapp-r<chatRoomId>", "evaluations": [] }`
in the `payload` field, plus `decisions` after a Validator evaluation of a
`contentCoverage` room (see "Polyadic mediation decisions"). A callback without
a room, or with neither evaluations nor decisions, is refused as
`invalid_payload`. The room name only gives the chat room id
(`getCallbackTarget()`); the registry reads the room's session, phase and
group from `chat_rooms` (#1376, see "External Result Callback"). The handler
publishes into the chat room of its trusted destination, and reports
`unknown_room` when the payload's room is not that chat room.
The bridge publishes only `Orientador` responses into the EthicApp group chat;
other agent outputs remain internal to Polyadic.

The Docker Compose PoC also includes a tiny external Express service:

```text
external-mock-service/
```

EthicApp reaches it through `EXTERNAL_MOCK_SERVICE_URL`, which defaults to
`http://external-mock-service:8510` in Docker Compose. When running EthicApp
outside Compose and the mock service locally, set
`EXTERNAL_MOCK_SERVICE_URL=http://localhost:8510`. The current endpoints are:

- `POST /response-review/student-result`: receives response text and a
  `locale` (`es-CL` or `en-US`; anything else gives `es-CL`) and returns a
  mock review of it as a `student-result/v1` document
  (`external-mock-service/student-result.js`): an overview, criteria with
  descriptions, bullets, the text backwards, a comparison, and a section of a
  kind v1 does not define, which renderers skip.
- `POST /chat-agent/respond`: receives a chat message and returns a processed
  chat-agent reply containing the processed message followed by its character
  count.

### Polyadic phase clock

A Polyadic room follows the clock of its phase (#1178, epic #1105), so the
guide's time milestones (25, 50 and 75 % of the phase) match the deadline
participants see, the minutes the teacher adds included. Polyadic's side is
ethicapp-ai-additions#259, implemented by ethicapp-ai-additions#260 ("Phase
clock" in `polyadic-agents/README.md`): a
room created without a clock is untimed, with no milestones and no time
notices to the agents.

- **Room creation.** When the phase has a clock (a duration, in an activity
  whose time mode is not `none`), `POST /rooms/:room/sessions` carries, next
  to `ethicapp_room_correlation_id` and never from the phase's settings:

  ```json
  { "phase_clock": { "duration_seconds": 900, "remaining_seconds": 884 } }
  ```

  `duration_seconds` is `stages.ends_at - stages.started_at`, extensions
  included; `remaining_seconds` is `ends_at` minus the database's
  `clock_timestamp()`, read (`helpers/phase-clock.js`) right before each
  room's request, including a room created late by the first chat message and
  the retry without configured settings. It is negative after the deadline:
  in soft mode, and on a hard-mode last phase, which its deadline never
  finishes. Both are whole seconds within Polyadic's bounds (duration 60 to
  86400, remaining time from -86400 to the duration). An untimed phase, a
  phase that is no longer current or a clock that cannot be read sends no
  `phase_clock`, and the room is created untimed.
- **"+1 min".** After an extension commits, `POST
  /activities/:id/phases/:phase_id/clock/extend` dispatches
  `phase-clock-changed` without waiting for it. The bridge sends
  `PUT /rooms/:room/sessions/active/clock` with `{ "phase_clock": {...} }`,
  read again for each request, to the room of every open chat room of the
  phase,
  waiting first for a room still being created. A `404` (no running session)
  counts as not running; any other failure is logged and reported in the job
  result, and never undoes the extension.
- **Discovery.** EthicApp sends `phase_clock`, at creation and after an
  extension, only when Polyadic's capability descriptor declares
  `session_inputs.phase_clock`, read through the descriptor cache (ten
  minutes; see "Capability descriptors" in
  `ethicapp/backend/external-services/README.md`). Against an older Polyadic,
  or while the descriptor is unavailable, no clock is sent and the rooms run
  as before.
- **Deprecated duration.** `session_duration_seconds` carries
  `status: "deprecated"` in the descriptor, so the design editor no longer
  offers it and shows it, with its deprecation notice, only on designs that
  store it (#733). Such a design still sends it; Polyadic gives the room a
  fixed clock from its start, unless a `phase_clock` comes in the same
  request, which wins.

The `phase-started` job result reports each timed room's clock as
`payload.rooms[].phaseClock`, and the `phase-clock-changed` result reports
`roomsUpdated`, `roomsNotRunning`, `roomsFailed` and each room's outcome and
clock.

### Case inputs from case analyses

Some services need, for some of their settings, a value EthicApp keeps with
the case: Polyadic's `contentCoverage` mode needs the case's topic list
(epic ethicapp-ai-additions#293). EthicApp enforces this from what the
service declares, without knowing the service (#1220).

**How a service declares a case input.** In its capability descriptor, a
`session_inputs` entry gets a `source` and, when only some configurations
need it, `required_when` (ethicapp-ai-additions README, "Session Inputs From
Case Analyses"; schema `capability-descriptor.v1.schema.json`, `$defs`
`sessionInput`):

```json
"session_inputs": {
  "discussion_topics": {
    "source": {
      "kind": "case_analysis",
      "document_schema": "topic-listing/v1",
      "pointer": "/topics"
    },
    "required_when": [
      { "field": "pipeline_type", "in": ["contentCoverage"] }
    ]
  }
}
```

- `source.document_schema` names the document of a case analysis, and
  `source.pointer` (RFC 6901, `""` for the whole document) the part sent
  under the entry's key. `require_reviewed: true` asks for the teacher's
  review; by default an unreviewed draft is enough.
- `required_when` lists conditions on instance configuration fields; the input
  is required when one holds for the field's effective value (the stored
  value, else the field's default). An entry with a `source` and no
  `required_when` is optional.

**How EthicApp finds the analysis.** A case-scoped adapter declares the
document its case analysis holds in the catalog, with unit `case`:

```json
{ "id": "case-analyst-topic-listing", "scopes": ["case"],
  "produces": [{ "documentSchema": "topic-listing/v1", "unit": "case" }] }
```

The case analysis of an input is the `case_analyses` row of the design's case
and one of those adapters. The catalog decides rather than the row's
`document_schema`, which a pending row may not have yet. The four Case
Analyst and mock case adapters declare `case-evaluation/v1`,
`evidence-inventory/v1`, `mock-case-analysis/v1` and `topic-listing/v1`; a
test checks each against the schema its adapter stores.

**What EthicApp enforces.** `helpers/case-session-inputs.js` computes the
inputs a configuration requires and resolves them; the validator
`services/case-input-validation.service.js` applies it to a design or one of
its phases. An input resolves only from a `ready` analysis that holds the
pointed part (and is reviewed when the source asks for it). Otherwise it is
`absent`, `pending` (a generation in flight), `failed` (the generation failed
or never answered, or the document lacks the part) or `not_reviewed`.

- **Design save.** `POST /designs` and `PATCH /designs/:id` (which is also
  how a design's case changes) check every enabled service of every phase,
  under the current AI service policy version, after the configuration
  validation. A required input that does not resolve refuses the save:

  ```json
  {
    "status": "err",
    "code": "MISSING_CASE_INPUTS",
    "message": "The case has no ready analysis for an input a phase's service needs: phase 2, polyadic-devils-advocate: discussion_topics needs the case's topic-listing/v1 analysis (pending).",
    "errors": [
      { "phaseIndex": 1, "serviceId": "polyadic-devils-advocate", "key": "discussion_topics",
        "documentSchema": "topic-listing/v1", "analysisServiceIds": ["case-analyst-topic-listing"],
        "status": "pending" }
    ],
    "warnings": []
  }
  ```

  A successful save answers the required inputs as `caseInputs`. Services the
  policy does not allow, and services whose descriptor cannot be read, are
  not checked: nothing is known of their inputs. The configuration
  validation already warns about the first (`not_allowed`) and, when they
  store settings, the second (`not_validated`).
- **Design editor.** `POST /designs/case-inputs` with `{ design, caseId,
  designId }` answers `{ inputs, missing, unchecked }` for the design as
  edited, under the case rule of a save (#924). The editor asks again, after
  a short pause, when the case or a phase's services or settings change, and
  shows each required input next to its service's settings, named by the
  producing service's label. It computes nothing itself.
- **Phase start.** `POST /activities/:id/phases/next` checks the phase's
  services under the session's pinned policy version, inside the start's
  transaction and after the design's own problems. A phase whose required
  input does not resolve does not start, and the route answers `422
  MISSING_CASE_INPUTS` with `phaseNumber` and `missing`; the dashboard shows
  the teacher a toast. A start by the deadline runner is refused the same
  way, its deadline is handled and logged, and the teacher starts the phase
  by hand. So a listing deleted or regenerating after the design was saved
  stops the phase instead of letting the service fail.

**Sending the value.** Adapters build the value with
`resolveCaseSessionInputs()` and send it, under the entry's key, only to
sessions or rooms whose configuration requires it (or, for an optional input,
when it resolves). The Polyadic adapter sends `discussion_topics` this way
(#1221, below). The tutor's `case_context`, which predates this contract,
is still built by its adapter (`helpers/tutor-mode.js`).

### Polyadic discussion topics

A `contentCoverage` room is created with the case's topics (#1221, epic
ethicapp-ai-additions#293; "Discussion topics" in
`polyadic-agents/README.md`): `discussion_topics` is the `topics` array of
the case's `topic-listing/v1`, in the listing's order, whether or not the
teacher reviewed it.

```json
{
  "prompt_inicial": "...",
  "pipeline_type": "contentCoverage",
  "locale": "es-CL",
  "ethicapp_room_correlation_id": "6f1c...",
  "discussion_topics": [
    { "id": "T1", "topic": "Responsabilidad profesional", "description": "..." }
  ]
}
```

- **Which rooms.** The bridge reads Polyadic's descriptor under the session's
  pinned AI service policy version (`sessionInputs.descriptor()`, from the
  descriptor cache) and asks `resolveCaseSessionInputs()` for the inputs of
  the configuration it sends: the phase's settings with `pipeline_type`
  resolved as above, so `AI_ADDITIONS_POLYADIC_AGENTS_PIPELINE_TYPE` counts
  too. It does so once per `phase-started` for all the phase's rooms, and
  for each room a chat message creates later. A configuration that requires
  nothing reads no analysis, and its rooms' bodies are byte for byte the ones
  sent before #1221; so are those of a Polyadic whose descriptor does not
  declare the input or cannot be read.
- **No room in another mode.** A required input whose analysis is absent,
  pending, failed or unreadable, or a session whose case cannot be read,
  stops the room before any request. Polyadic's 400 that names a case input
  (`{"detail": {"field": "discussion_topics", ...}}`), and any 400 for a
  configuration that requires one, fail the room instead of the retry
  without configured settings. Phase start already refuses a phase whose
  inputs are missing (#1220); this covers a listing that changed between the
  phase's start and the room's creation, and a listing Polyadic finds
  invalid.
- **Where a failure shows.** No teacher view shows Polyadic rooms yet. The
  room's room job fails (`status: failed`) and records why in its
  `instantiation_report.failure`: `{ reason, missing?, rejection? }`, with
  `reason` `missing_case_inputs` (and the helper's `missing` list),
  `case_inputs_unreadable`, `case_input_rejected` (`rejection: { field,
  error, paths }`, without Polyadic's messages, which may quote the topics)
  or `configuration_rejected` (Polyadic's answer). The `phase-started` job
  fails and lists the rooms as `payload.roomsFailed[]` (`{ room, reason,
  ... }`); `chat-message-received` fails with the same `reason` and does not
  forward the message, and the group's next message tries again. Other
  creation failures are listed in `roomsFailed` too, and recorded on the
  room job the same way, but leave the `phase-started` job `completed` as
  before. Their reason is `session_creation_timed_out` when neither the
  creation request nor its resend got an answer (#1227, see the resend's
  outcomes above; Polyadic may have created the room anyway), and
  `session_creation_failed` otherwise, with `statusCode` when Polyadic
  answered one.
- **What was sent.** A room created with case inputs records them on its
  room job, in `instantiation_report.caseInputs`, and in the job result's
  `payload.rooms[].caseInputs`, so the export (#1222) can resolve topic ids
  after the listing changes:

  ```json
  [{ "key": "discussion_topics", "serviceId": "case-analyst-topic-listing",
     "caseId": 51, "documentSchema": "topic-listing/v1", "pointer": "/topics",
     "jobId": "9b0c...", "generatedAt": "2026-11-14T09:30:00.000Z",
     "reviewedAt": null, "ids": ["T1", "T2", "T3"] }]
  ```

  `jobId` is the listing's generation (null after a teacher's edit), and
  `generatedAt` and `reviewedAt` tell which version was sent. The topics'
  texts are not recorded. Rooms without case inputs record nothing new on
  their room job.

Code: `external-services/adapters/polyadic-bridge.case-inputs.js`. Tests:
`external-services/adapters/__tests__/polyadic-bridge-case-inputs.adapter.node-test.mjs`.

### Polyadic mediation decisions

A `contentCoverage` room's Validator decides, window by window, whether the
guide should ask about a topic the group has not discussed. Each evaluation
is a `mediation-decision/v1` record (#1222, epic
ethicapp-ai-additions#293; contract "Mediation Decision Record" in the
ethicapp-ai-additions README, schema copy in
`canonical-schemas/ai-additions/`), `no_intervention` included. Polyadic
sends the records in the callback that follows the evaluation, as a
top-level `decisions` list next to `room` and `evaluations`, with the room's
correlation id ("Mediation decisions" in `polyadic-agents/README.md`).

**Receiving.** The bridge's `callback-received` handler publishes the
evaluations as before, then handles `decisions`:

- A callback with `evaluations: []` and at least one decision (the guide did
  not speak: `NO_INTERVENE`, a cooldown, an empty reply, an unparsable
  Validator reply) is accepted; before #1222 it was `invalid_payload`. A
  callback with neither evaluations nor decisions is still refused, and a
  callback without `decisions` is handled, and its result stored, exactly
  as before.
- Each record is validated against the schema copy and the contract's
  integrity rules (`services/mediation-decision-records.js`, with the
  problem codes of `validate_mediation_decision()`). An invalid record is
  skipped and logged with the room, its index, its `decisionId` (when it is
  a UUID) and the problem codes and paths, never its text; the evaluations
  and the other records are processed.
- Valid records are stored once per service and `decisionId`
  (`external_service_mediation_decisions`, V46): a callback delivered twice
  stores nothing new. Each row keeps the record verbatim and the room's
  session, phase, group and chat room (`chat_room_id`, V56), the room job
  and the callback's result. When it
  is stored, each window reference's `correlationId` (the
  `ethicapp_correlation_id` EthicApp sent with the message: the id of its
  `chat-message-received` job) is resolved to the chat message that job
  forwarded, the job's `chat_message_id` (null when a reference has no
  correlation id or matches no job of the service in the session). For an
  `intervened` record, the chat message the same callback published for
  `intervention.agent` is its intervention message.
- The messages a decision refers to are rows of
  `external_service_mediation_decision_messages` (epic #1364, decision C),
  written by the statement that stores the decision: one per resolved
  window message (`role` `window`), the intervention message
  (`intervention`), and each resolved evidence message of a topic
  (`evidence`, with the topic's `topic_id`). A message in the window that is
  also evidence has a row for each role. Unresolved references and the
  order stay in the record. The links are the only store of the message ids
  (V57 dropped the positional columns of V46 and V47, #1380): the report's
  reader aligns them with the record again, through the correlation ids of
  the jobs that forwarded each linked message, so a reference whose message
  has no link of its role reads as null.
- A record may carry the room's topic coverage as the Validator saw it,
  the optional `topicCoverage` key (#1233, ethicapp-ai-additions#313): each
  topic of the room with its level (`pending`, `partial`, `developed`) and
  the participant messages cited as evidence, as references like the
  window's. The schema copy and the integrity rules check it (codes
  `duplicate_topic_id`, `unknown_topic_id`, `coverage_mismatch` and
  `duplicate_message_ref`). The record is stored verbatim, the coverage
  included, and each evidence reference is resolved like a window reference
  and linked with its topic; the report reads one array per topic, aligned
  with its evidence. Evidence may cite messages of earlier windows; they
  resolve the same way. A record without coverage has no evidence links.
- The callback's adapter result adds `payload.decisions`: `{ received,
  stored: [decisionId], duplicates: [decisionId], invalid: [{ index,
  decisionId, problems }], storage? }`, where `storage` is `failed` when the
  store rejected (logged with ids only) or `unavailable` without a store. A
  callback with decisions only is `failed` when none of them was stored now
  or before; one that also published messages stays `completed`.

**Exporting.** The chat transcript (`GET /activity/:session_id/chat_transcript`)
lists the decisions next to the conversation they refer to, as rows the
bridge contributes (see "Report contributions"). A session without stored
decisions keeps its transcript exactly as before: the same four
`polyadic_agent_*` columns and values. With decisions, the bridge adds
`polyadic_agent_decision_id` and these columns after its own, and two kinds
of rows, told apart by `polyadic_row_kind`. The report's other rows leave the
new columns empty.

`polyadic_agent_decision_id` (#1226) is on agent message rows: the
`decisionId` of the decision that asked the agent to speak, from the
evaluation's `trigger.decision_id` (ethicapp-ai-additions#303), else empty
(also when it is not a UUID). It equals that decision row's
`polyadic_decision_id`, so a guide intervention and its decision join both
ways: the decision row's `polyadic_decision_intervention_message_id` is the
guide row's `id`. Decision and room rows leave it empty.

A decision row (`polyadic_row_kind = decision`) is placed in its room's
phase, question and group at the decision's `decidedAt`. Its `message`,
`id`, `user_id` and `reply_to` are empty, `author_role` is
`external_service`, `name` and `polyadic_agent_name` are the deciding agent
(`Validator`, #1228), `polyadic_agent_trigger` and `polyadic_agent_in_reply_to`
are empty and `polyadic_agent_visible_to_students` is `false`:

| Column | Value |
| --- | --- |
| `polyadic_decision_id` | The record's `decisionId` (UUID). |
| `polyadic_decision_pipeline_type` | The room's discussion mode, `contentCoverage`. |
| `polyadic_decision` | `intervene`, `no_intervention` or `unparsed` (a Validator reply in neither documented format; its reason keeps it verbatim). |
| `polyadic_decision_category` | `CONSTRUCTIVE` or `STUCK` for an intervention, else empty. |
| `polyadic_decision_topic_id` | The topic the decision asks the guide to raise (`T#`), else empty. |
| `polyadic_decision_topic_name` | That topic's text as the room received it. |
| `polyadic_decision_reason` | The Validator's reason as it wrote it. Model text that may quote participants; see "Erasure" below. |
| `polyadic_decision_trigger_kind` | What started the evaluation, `adaptive_window`. |
| `polyadic_decision_trigger_reason` | Why the window closed: `max_messages`, `quiet_timeout` or `max_wait`; empty when the trigger has no reasons. |
| `polyadic_decision_window_message_ids` | The evaluated participant messages, oldest first, as a JSON array of the transcript's `id` values (`[512,513,null]`); `null` where a message could not be resolved. |
| `polyadic_decision_window_polyadic_message_ids` | The same messages as Polyadic's ids, a JSON array in the same order. |
| `polyadic_decision_intervention_status` | `intervened`, `suppressed`, `failed` or `not_requested`. |
| `polyadic_decision_intervention_agent` | The agent asked to intervene (`ConversationGuide`), else empty. |
| `polyadic_decision_intervention_message_id` | The transcript `id` of the guide's message, for `intervened`, when the same callback published exactly one message of that agent; else empty. |
| `polyadic_decision_intervention_polyadic_message_id` | Polyadic's id of the guide's message, for `intervened`. |
| `polyadic_decision_intervention_suppressed_by` | Why the guide did not speak (`cooldown`), for `suppressed`. |
| `polyadic_decision_decided_at` | The record's `decidedAt` as sent, ISO 8601 with offset. The row's `time` is the same instant in UTC. |

A room row (`polyadic_row_kind = room_topics`) gives the topic list a room
was created with, so a reader can resolve every topic id without EthicApp.
There is one per room job with decisions whose `instantiation_report`
recorded `discussion_topics` (#1221), placed in the room's phase, question
and group at the room job's creation. No agent wrote it: its `name` and
`external_agent_id` are empty (#1228), and so are the `polyadic_agent_*`
columns:

| Column | Value |
| --- | --- |
| `polyadic_room_topics` | A JSON array `[{"id":"T1","name":"..."}]` with the ids the room received, in order. |
| `polyadic_room_topics_status` | `as_sent` when the case's listing is still the version the room received (same generation, generation time and review time), and `name` holds each topic's text; `listing_changed` when the listing was regenerated or edited since, and `listing_unavailable` when it is gone or cannot be read: then every `name` is null, since today's texts may not be the ones the room saw. The decision rows keep the names of the topics they name, as the room received them, whatever the listing says now. |

A room created before #1221 recorded no topic list and has no room row. The
transcript's `id` column is EthicApp's chat message id, so the window and
intervention columns join with the participants' and the guide's rows of
the same CSV. Polyadic's ids are given beside them for a reader who also
holds Polyadic's data.

**Topic coverage.** When at least one decision of the session carries a
`topicCoverage` (#1233), the transcript adds four columns after the room
columns, on the decision rows. A transcript whose decisions carry none, as
every transcript did before #1233, keeps exactly the columns and values
above. Within a transcript that has the columns, a decision without coverage
leaves them empty, and so do the room rows and the report's other rows.

| Column | Value |
| --- | --- |
| `polyadic_decision_topic_status` | The level, in this decision's coverage, of the topic the decision names (`polyadic_decision_topic_id`): `pending`, `partial` or `developed`. Empty when the decision names no topic. |
| `polyadic_decision_coverage_status` | The outcome of the tracker's run on this window: `updated` (it raised a topic's level or gave a topic new evidence), `unchanged` (nothing new) or `failed` (no valid reply; the coverage is the previous one). |
| `polyadic_decision_coverage_updated_topic_ids` | The topics this run updated, a JSON array of ids (`["T2"]`); `[]` for `unchanged` and `failed`. |
| `polyadic_decision_coverage_topics` | The room's cumulative coverage as the Validator received it, a JSON array with every topic of the room in the room's order: `[{"id":"T1","status":"developed","evidence_message_ids":[5101,5104,null],"evidence_polyadic_message_ids":[101,104,109]}]`. `evidence_message_ids` are the transcript `id` values of the messages cited as evidence, in the order the tracker accepted them, `null` where a message could not be resolved; `evidence_polyadic_message_ids` are the same messages as Polyadic's ids. A topic carries at most its 20 most recent citations; older ones are in the rows of the decisions whose windows cited them. |

The value of `polyadic_decision_coverage_topics` stays within the report's
limit of 10000 characters per value: when the full array would not fit,
`evidence_polyadic_message_ids` is left out of every topic, and when even
then it would not fit, both evidence lists are. With the contract's limits
(20 topics of 20 citations) the transcript ids always fit.

The coverage is exported on the decision rows because it is the input of
that decision: a reader sees on one row which topic the Validator chose, its
reason, the level of that topic and of every other one, and what the window
changed, and the latest decision row of a group gives the group's coverage
at that time. Rows of their own, one per topic and decision, would add up to
20 rows at each decision's time, all between the participants' messages,
and the reader would join them back by decision id to see what the
Validator saw. The topic names are in the room row, keyed by the same ids,
and the evidence ids join with the participants' rows of the same CSV.

**Erasure.** The records hold no participant text of their own: the window
refers to messages by id. Their `reason` is model text that may name, quote
or paraphrase participants, so forgetting a student or a teacher redacts it
the way Polyadic redacts the agents' replies (ethicapp-ai-additions #214):
in every group the account wrote in, its names (first name, last name, full
name and their words of three or more letters) and every run of six or more
consecutive words of its messages there (ignoring case and punctuation, a
word cut at either end included) become the placeholder, in the stored
record and in the callback's stored `raw_payload`. The redaction runs in the
management console's anonymization step, before the step replaces the
account's messages and names, which are its terms
(`management-console/backend/helpers/mediation-decision-erasure.js`); the
`user-forgotten` request that follows asks Polyadic to forget the account,
after which Polyadic redacts the reasons of later records itself. The window
references and ids need nothing, and neither does the topic coverage
(#1233), which holds topic ids and message references only. A record that arrives between the
anonymization and Polyadic's erasure (a room still running) is stored as
sent.

Code: `external-services/adapters/polyadic-bridge.decisions.js`,
`services/external-service-mediation-decisions.service.js`,
`services/mediation-decision-records.js`. Tests:
`external-services/adapters/__tests__/polyadic-bridge-decisions.adapter.node-test.mjs`,
`services/__tests__/mediation-decision-records.node-test.mjs`,
`services/__tests__/external-service-mediation-decisions.service.node-test.mjs`
and its integration test.

## Hook Dispatch

EthicApp dispatches hooks only to services enabled in the phase design:

```json
{
  "externalServices": {
    "enabledServiceIds": ["mock-ai-response-review"]
  }
}
```

The registry accepts `enabledServiceIds` and filters subscribers by service id.
This keeps phase and response hooks scoped to services selected by the teacher.
It also drops the services the AI service policy gate does not let through
(`effectiveServiceIds()`, #815: the session's pinned policy version and the
connection), so a design that selects one reaches nothing for it and creates no
job.

An activity launched with its AI services turned off (`aiServices: false` on
`POST /activities`, stored in `sessions.ai_services_enabled`, #970) enables no
service in any phase: `getPhaseExternalServices()` and
`getEnabledExternalServiceIdsBySessionId()` (`helpers/designs-helper.js`)
return none for its session, whatever the design selects. No session hook
reaches a service and no job is created, a callback without a job is refused,
and the student app is given no usable services. `phase-ended` and
`activity-finished` still reach the registry, which closes the session's room
jobs. The design is not changed.

Each handler also receives `context.serviceConfiguration` (#734): the settings
the phase stores for that service in
`externalServices.configurations[serviceId]` (see "Design Schema"), or `{}`
when there are none or the hook has no phase. Adapters pass these values to
the AI service when they create rooms or sessions; a key that is not set means
the service default.

Phase hooks and `student-results-reading` also carry `context.locale` (#1124):
the activity's locale, `es_CL` or `en_US`, from the design's
`designs.language_code` (`helpers/activity-locale.js`). Services write the
texts they show students in that language. A design that has activities
keeps its language and its case (`PATCH /designs/:id` answers 409
`DESIGN_CASE_LOCKED`), so the locale does not change while an activity runs.

`case-created` follows the same rule for cases: it reaches only the services the
teacher chose when creating the case (`analysisServiceIds` in `POST /cases`).
They store their results in `case_analyses`, which the case creator reads,
edits and regenerates through `/cases/:id/analyses`. Each generation is reserved
in `case_analyses` before it is dispatched, so concurrent generations and
teacher edits cannot overlap it; a reservation that its adapter does not start
is released.

Current event hooks:

- `student-response-submitted`: dispatched when a student submits a supported
  response from `POST /activities/:id/response`.
- `phase-started`: dispatched when the teacher transitions a session into a phase.
- `phase-ended`: dispatched when the teacher transitions a session away from the
  previously active phase.
- A phase restart (epic #1414) dispatches `phase-ended` and then
  `phase-started` for the restarted phase, the second once the first has
  finished, both with `reason: "restart"` (see "Phase hooks" in "Hook
  contexts v2" and "Phase restarts" below). There is no restart hook.
- `phase-clock-changed`: dispatched after the teacher adds a minute to the
  current phase's deadline (#1112), so services can follow the new clock
  (#1178, see "Polyadic phase clock").
- `chat-message-received`: dispatched when a chat message is posted to a phase
  group chat.
- `callback-received`: dispatched when an external service calls the callback
  endpoint. Replaces the earlier `external-service-result` hook.
- `activity-started`: dispatched once when the teacher transitions a session into
  `in_progress` (its first phase), so adapters can run any preparation/warm-up.
  It does not fire on ordinary phase-to-phase advances. Resolved against the
  services enabled for the phase being entered.
- `participant-activity`: an ephemeral hook (epic #601, #654), dispatched
  with `dispatchEphemeralHook()` while a participant writes in a group chat,
  without jobs or callbacks (see "Composing signal").
- `activity-finished`: dispatched when the teacher finishes an activity, so
  adapters can run any required cleanup (close rooms, release provider sessions,
  flush state). Resolved against the **union of services enabled across all
  phases** of the activity design, so any service that may have opened
  provider-side state is notified to clean up regardless of which phase the
  activity finishes on (including early/incomplete finishes). Replaces the earlier
  single-service `session-ended` hook.

> **Enabled-service resolution differs by lifecycle hook.** `activity-started` is
> phase-scoped (resolved from the phase being entered, since preparation is
> relevant to that phase). `activity-finished` resolves against the union of
> enabled services across all phases of the design, guaranteeing that no
> provider-side state leaks past the end of the activity.

The phase transition and `activity-started` hooks are dispatched from:

```text
ethicapp/backend/helpers/phase-start-helper.js
POST /activities/:session_id/phases/next (after its transaction commits)
```

The `activity-finished` hook is dispatched from:

```text
ethicapp/backend/controllers/activities/activities-teacher.js
POST /activities/:session_id/finish
```

The student response hook is dispatched from:

```text
ethicapp/backend/controllers/activities/activities-student.js
POST /activities/:id/response
```

The `mock-ai-response-review` adapter uses this hook to demonstrate a
student-facing result without requiring a real asynchronous provider (#1134).
It sends the submitted free-text response to the mock service, publishes the
`student-result/v1` document the service returns to the student who submitted
the response through `publishStudentResult(...)`, and records counts in the
job's callback result. The document is in the activity's language
(`context.locale`, `es-CL` or `en-US`), and in `es-CL` when the hook carries no
locale. When the mock service does not answer, the adapter publishes a
document with `status: "unavailable"`. Its catalog entry declares the
document's schema (see "Student output declaration").

The chat message hook is dispatched from:

```text
ethicapp/backend/controllers/group-messages.js
POST /chat_rooms/:id/messages
```

The fields each hook's context carries are described in "Hook contexts v2"
below.

Groups are ephemeral in EthicApp and are scoped to a phase. Chat-oriented
adapters should therefore key any accumulated conversation state by at least
`phaseId` and `groupId`; from the cutover, by the chat room (`chatRoomId`),
which a phase restart replaces.

### Hook contexts v2

From the cutover release of the generic item, response and chat model (epic
#1364, the release that merges `integration-1294-item-model` into `main`),
every activity hook carries a context of version 2. The routes and sockets
build them with the builders below since #1376:

- `POST /activities/:id/response` builds `student-response-submitted` from
  the stored `responses` row and its `item_instances` row;
- `POST /chat_rooms/:id/messages` builds `chat-message-received` from the saved `chat_messages` row and its
  room. An agent's message (`publishGroupChatMessage()`) dispatches no hook;
- the composing signal builds `participant-activity` (since #1373);
- `dispatchPhaseHook()` builds `phase-started`, `phase-ended`,
  `activity-started` and `phase-clock-changed` from the ids its callers pass,
  and the activity finisher builds `activity-finished`
  (`helpers/hook-dispatch-contexts.js`).

The phase's key and context items are read from the activity's design
snapshot: `stages.number` names `snapshot.phases[number - 1]`
(`helpers/activity-design.js`). Every activity has one since V57 (#1380). A
context that cannot be built (a phase the snapshot has no entry for) is not
dispatched; `phase-ended` and `activity-finished` then still reach the
registry with no service, so they close the room jobs.

Hook contexts are internal to this repository (epic #1364, decision F): the
adapters and `manifest.json` live in `ethicapp/backend/external-services/`,
and an AI Additions service sees only what its adapter sends it. The contract
below binds the adapters.

**Builders.** `ethicapp/backend/external-services/hook-contexts.js` holds one
pure builder per hook. Each takes the rows the caller already read and returns
a frozen context; it throws a `TypeError` naming the field when one is missing
or malformed, or when the rows do not belong together (an item instance of
another phase, a room of another session, a message of another room).

| Hook | Builder | Input |
| --- | --- | --- |
| `student-response-submitted` | `buildStudentResponseSubmittedContext({ session, phase, itemInstance, response })` | the `responses` row stored and the `item_instances` row it answers |
| `chat-message-received` | `buildChatMessageReceivedContext({ session, phase, room, message, contextItemKeys })` | the `chat_messages` row saved and its `chat_rooms` row |
| `participant-activity` | `buildParticipantActivityContext({ session, room, userId, kind, receivedAt, ttlSeconds })` | the room the participant writes in |
| `report-building` | `buildReportBuildingContext({ session, reportType, itemType, rows })` | the report being built |
| `phase-started`, `phase-ended`, `activity-started` | `buildPhaseTransitionContext(hookName, { session, phase, startedPhase, endedPhase, contextItemKeys })` | the phase the hook is about |
| `phase-clock-changed` | `buildPhaseClockChangedContext({ session, phase })` | the phase whose deadline moved |
| `activity-finished` | `buildActivityFinishedContext({ session, endedPhase })` | the last active phase, or none |

`session` is the `sessions` row (`{ id }`). `phase` is the `stages` row's
`id` and `number` with `key`, the key of that phase in the activity's design
snapshot. Ids may arrive as strings, as node-postgres returns `bigint`
columns, and leave as numbers. `resolveContextItemKeys(designPhase)` gives
the `contextItemKeys` of a snapshot phase.

**Common fields.**

- `contextVersion`: `2` in every context, so a service facing an EthicApp
  release it does not match refuses the hook visibly (roadmap #1294, "AI
  Additions contracts").
- `sessionId`, `phaseId`, `phaseKey` and `phaseNumber` say where the hook
  happens. `phaseKey` is the phase's key in the design snapshot
  (`canonical-schemas/design/`); `phaseNumber` is `stages.number`, from 1.
  The ephemeral `participant-activity` carries only `sessionId` and
  `phaseId`.
- No context carries `questionId`: no alias of it survives the cutover. Items
  are named by `itemInstanceId` and `itemKey`, chats by `chatRoomId`.
- No context carries `designType`. A phase holds items of any registered
  type; each response names its own `itemType`.

**Fields the dispatch adds.** The builders never set them
(`DISPATCH_CONTEXT_FIELDS`):

| Field | Added by | Hooks |
| --- | --- | --- |
| `serviceId` | the registry, per service | all |
| `jobId`, `correlationId` | the registry, the job created for the dispatch | hooks dispatched with `dispatchHook()` |
| `enabledServiceIds`, `serviceConfiguration` | the registry, from the phase's `externalServices` | hooks dispatched with `dispatchHook()` |
| `locale` | `dispatchPhaseHook()`, from the design's language | the hooks it dispatches: the phase hooks, `student-response-submitted` and `chat-message-received` |

`callback-received` keeps its own context (`requestPayload`, `auth`,
`job`, `callbackDestination`), described in "External Result Callback".

**`source`.** `student-response-submitted` carries `source: { kind:
"response", id: responseId }` and `chat-message-received` carries `source:
{ kind: "chat_message", id: chatMessageId }`. The kinds are those of
`JOB_SOURCE_KIND` (#946); in v2 the id is always a `responses` or
`chat_messages` row, so one kind names one table. The registry records it in
the job's `response_id` or `chat_message_id` column (V56, #1376), with a
foreign key, and a callback handler reads it back as `context.job.source`.
The builders require the stored row, so a v2 context never has a `null`
source.

**Job and result columns.** Each job a hook dispatch creates records,
besides `session_id`, `phase_id`, `group_id` and `user_id`, the ids of the
generic model its context names: `item_instance_id`, `response_id`,
`chat_message_id` and `chat_room_id` (V56, #1376), each a foreign key that
is set to `NULL` when its row goes. A room job records its `chat_room_id`. A
job's source is its `response_id` or `chat_message_id`; V57 dropped the v1
`question_id` (V15) of jobs and results and the polymorphic `source_kind`
and `source_id` (V38) of jobs (#1380). A callback's result copies the four
ids from the job it correlates with, so a result names the response,
message, item and room its job was about; a result without a job names none.

**`student-response-submitted`.**

```json
{
  "contextVersion": 2,
  "sessionId": 11,
  "phaseId": 22,
  "phaseKey": "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e6f",
  "phaseNumber": 2,
  "groupId": 301,
  "userId": 77,
  "responseId": 9001,
  "itemInstanceId": 501,
  "itemRevision": 1,
  "itemKey": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
  "itemType": "semantic-differential",
  "responseSchema": "semantic-differential-response/v1",
  "body": { "value": 4, "justification": "Because it is fair." },
  "iteration": 1,
  "source": { "kind": "response", "id": 9001 }
}
```

- `groupId` is the response's group, `null` in an individual phase.
- `responseId` is the `responses` row. Responses are append-only, and each
  context names one row and its `iteration`, so a tutor result stays
  attached to the exact submission it reviewed (#948).
- `itemInstanceId`, `itemKey` and `itemType` name the item answered. The
  item's definition stays in its `item_instances` row and in the design
  snapshot; an adapter that needs the question's text reads it there.
- `itemRevision` is the revision of the item the participant answered, an
  integer from 1, from the stored response (`responses.item_revision`). A
  text correction keeps the item instance and raises its revision (epic
  #1414, see "Phase restarts" below), so a response to the corrected item
  names the new revision, and one stored before the correction keeps the
  old one even if it is dispatched later. It was added within
  `contextVersion: 2` (#1431): a handler that ignores it behaves as before.
  The tutor keys its sessions by it.
- `responseSchema` and `body` are the response document as stored, already
  validated by the item type registry. For a semantic differential item,
  `body` follows `semantic-differential-response/v1`: `value`, the point
  picked, and an optional `justification`. `body` is a copy, so a handler
  cannot change the stored response.
- The hook reaches only the services whose `supportedItemTypes` name
  `itemType` (see "Supported item types" below).

**`chat-message-received`.**

```json
{
  "contextVersion": 2,
  "sessionId": 11,
  "phaseId": 22,
  "phaseKey": "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e6f",
  "phaseNumber": 2,
  "groupId": 301,
  "chatRoomId": 88,
  "chatMessageId": 4242,
  "userId": 77,
  "parentId": null,
  "itemInstanceId": null,
  "content": "I disagree with the second point.",
  "contextItemKeys": ["0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"],
  "source": { "kind": "chat_message", "id": 4242 }
}
```

- `chatRoomId` is the phase and group's room (`chat_rooms`), one per phase
  and group; `groupId` is the room's group.
- `chatMessageId`, `userId`, `parentId` and `content` come from the saved
  `chat_messages` row. `itemInstanceId` is the item the message is about,
  when the message names one.
- `contextItemKeys` are the items the phase's services receive as context
  (see "Context items" below).
- The v1 `savedMessage` and `notificationPayload` objects are gone: an
  adapter replying to the message uses `chatMessageId` as the parent.

**`participant-activity`.** The composing signal's ephemeral hook keeps its
v1 rules (no text, keys or length; see "Composing signal"), and the room
replaces the question:

```json
{
  "contextVersion": 2,
  "kind": "composing",
  "sessionId": 11,
  "phaseId": 22,
  "groupId": 301,
  "chatRoomId": 88,
  "userId": 77,
  "receivedAt": "2026-12-21T10:00:00.000Z",
  "ttlSeconds": 30
}
```

**`report-building`.** One responses report is built per item type present
in the activity, so a responses context names its `itemType`; the chat
transcript covers every room and has `itemType: null`. Contributions keep
attaching to rows by response or message id (#945, #948).

```json
{
  "contextVersion": 2,
  "reportType": "responses",
  "sessionId": 11,
  "itemType": "semantic-differential",
  "rows": [{ "responseId": 9001 }]
}
```

**Phase hooks.** `phase-started`, `phase-ended` and `activity-started` carry
the phase they are about (the started phase, or the ended one for
`phase-ended`), the transition's `startedPhaseId` and `endedPhaseId`, why it
happens (`reason`), and the phase's `contextItemKeys`:

```json
{
  "contextVersion": 2,
  "sessionId": 11,
  "phaseId": 22,
  "phaseKey": "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e6f",
  "phaseNumber": 2,
  "startedPhaseId": 22,
  "endedPhaseId": 21,
  "reason": "start",
  "contextItemKeys": ["0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"]
}
```

`reason` (epic #1414, `PHASE_TRANSITION_REASON` in `hook-contexts.js`) is
`"start"` for every ordinary start, by the teacher or by a deadline, and
`"restart"` for a phase restart. It was added within `contextVersion: 2`: a
handler that ignores it behaves as before. A restart's `phase-ended` and
`phase-started` both name the restarted phase as `phaseId`,
`startedPhaseId` and `endedPhaseId`; the builder refuses a restart context
that names two phases, and an `activity-started` restart:

```json
{
  "contextVersion": 2,
  "sessionId": 11,
  "phaseId": 22,
  "phaseKey": "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e6f",
  "phaseNumber": 2,
  "startedPhaseId": 22,
  "endedPhaseId": 22,
  "reason": "restart",
  "contextItemKeys": ["0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"]
}
```

`phase-clock-changed` carries `contextVersion`, `sessionId`, `phaseId`,
`phaseKey` and `phaseNumber`, and no `reason`. `activity-finished` carries the same fields for
the last active phase, with `startedPhaseId: null` and `endedPhaseId`; when
no phase had started, every phase field is `null`.

**Context items.** The designer chooses which items of a phase its agents
receive as context, in the design v2 phase field
`externalServices.contextItemKeys` (roadmap #1294, decision 6; see "Design
Schema"). A missing or empty list means every item of the phase, in design
order. `resolveContextItemKeys(designPhase)` applies that rule to the
activity's design snapshot, and the room-related contexts (the phase
transitions and `chat-message-received`) carry the result as
`contextItemKeys`. It replaces the Polyadic bridge's use of the phase's first
question (`getFirstQuestionIdForPhase`): a room service reads the definitions
of those items from the phase's `item_instances` by key.

**Supported item types.** Each catalog entry that lists
`student-response-submitted` declares `supportedItemTypes`, the item type ids
(`canonical-schemas/items/`) whose responses it processes, and a response
hook goes only to the services that name the response's `itemType`:

```json
{
  "id": "argumentation-tutor-system",
  "hooks": ["student-response-submitted", "phase-ended", "callback-received"],
  "supportedItemTypes": ["semantic-differential"]
}
```

- `catalog.js` validates the field: a non-empty list of the item type
  registry's types (`KNOWN_ITEM_TYPES`: `semantic-differential`,
  `rankable-list`) without repetitions, only on an entry that lists a
  response hook (`RESPONSE_HOOKS`). A malformed value rejects the catalog. An
  entry that lists the hook without the field receives no response hook; the
  shipped catalog's test requires the field on every such entry.
- `servicesForItemType(services, itemType)` in `catalog.js` selects, in
  order, the services whose declaration names `itemType`. The registry keeps
  each registered service's `supportedItemTypes` (`[]` when undeclared), and
  `dispatchHook()` applies the filter to `student-response-submitted` before
  the policy gate (#1376): a filtered service gets no job.
- The tutor (`argumentation-tutor-system`) and the development review
  (`mock-ai-response-review`) declare `semantic-differential`, the one type
  launched.
- Room services declare none. `chat-message-received`, `participant-activity`
  and the phase hooks are per room or per phase, and a room exists for every
  phase and group whatever items the phase holds, so they are filtered by the
  phase's enabled services only. The items a room agent receives as context
  are chosen per phase by `contextItemKeys`. If a room service ever has to
  restrict its context items by type, that needs a declaration of its own,
  because `supportedItemTypes` means "the responses this service processes".

**Polyadic rooms.** The Polyadic bridge names each room by its chat room id,
`ethicapp-r<chatRoomId>`, in place of `ethicapp-s<session>-p<phase>-g<group>`
(#1376). A room opened by a phase restart is a new chat room, so its Polyadic
room cannot collide with the closed one. AI Additions treats room names as
opaque. A callback's room gives only the chat room id: the registry reads the
room's session, phase and group from `chat_rooms` (see "External Result
Callback"). A room name that does not match the pattern names nothing, and a
chat room id with no row is refused. Room jobs follow `phase-ended` and
`activity-finished`, not the room's `closed_at`, which only a restart sets.

**The tutor's client context.** The tutor echoes the `client_context`
EthicApp sends it, unchanged, in its callbacks (epic #1364, decision E;
ethicapp-ai-additions#343). EthicApp puts the v2 ids in it (#1376):
`{ service, contextVersion, correlationId, sessionId, phaseId, groupId,
userId, responseId, itemInstanceId, itemKey }`, and reads them back from the
callback's `client_context` (`callbackIdsOf()` in
`adapters/ats-feedback.utils.js`). Until #343 is deployed, a tutor copies
`sessionId`, `phaseId`, `questionId` and `groupId` to the payload's top level
with `userId`: those are read instead, `questionId` is ignored, and the
callback names no response or item instance. Its job, which records both,
is its destination either way. This top-level fallback stays until #343 is
deployed; the generic model cutover runbook (#1381) orders its removal.

### Report contributions

`report-building` (epic #620, #944) is a hook with its own collecting
dispatch, `registry.collectReportContributions(reportType, context)`, not
`dispatchHook()`, which ignores it. While an activity report is built, it asks
the adapters of the services that are registered, subscribed to the hook and
have at least one job in the session, whatever the AI service policy says
today. Each handler is awaited under a 5-second timeout and returns a
contribution: columns keyed by the report's rows and, for the chat transcript,
rows of its own. It reads its stored results through a reader limited to its
own service and the report's session. No job or result row is created and no
AI service is called. A handler that fails, times out or returns an invalid
contribution gets its own outcome and is left out; the others are unaffected.

Since #1375 the context is v2 and names the report's item type: one
responses report is built per item type, with `itemType` set, and asks only
the services whose `supportedItemTypes` names it; the chat transcript is by
room, has `itemType: null` and asks every service that worked in the session
(see "Hook contexts v2"). A stored result belongs to the report row of the
response or chat message that the V56 foreign keys of the result or its job
name (`response_id`, `chat_message_id`), which the reader hands to the
adapter as `source`.

Both reports merge the completed contributions (#945):
columns after the report's own, by service in subscription order, and, in the
chat transcript, contributed rows attributed to the service, or to the
author a row names (`authorName`, #1228), and placed by time in the room of
their phase and group. Contributed rows must name a phase, item instance and
group of the session.
The export's audit row records each contribution's outcome and counts, never
its values. Without contributions the CSV is unchanged byte for byte. The dev
mock adapters `mock-ai-response-review` and `mock-chat-agent` contribute, for
local verification.

The Polyadic bridge contributes to the chat transcript (#949). Each agent
message it published from a callback (#947) gets `polyadic_agent_name`, the
agent that wrote it (from the callback; for a callback redacted before V44
kept agent names, from the message row's agent, #1155), `polyadic_agent_trigger`, `polyadic_agent_in_reply_to`
and `polyadic_agent_visible_to_students = true`. Each evaluation a callback
carried but the bridge did not publish becomes a row at the callback's receipt
time, with the same columns and `polyadic_agent_visible_to_students = false`.
Its `name` is the name the room shows for the agent, the evaluation's
`display_name`, else the agent's canonical name (`Validator`), so it no longer
reads as the guide (#1228); published messages keep the name they show in the
chat (`agente`).
The callback handler records, for each message it publishes, the index of the
evaluation it came from (`publishedMessages[n].evaluationIndex`), so each
unpublished evaluation is added exactly once. For callbacks stored without
that index, a chat agent's evaluations are added only when none of its
evaluations was published; when some were, which ones failed cannot be told,
and none is added. Messages published before #947 get no values.

A forgotten student's chat keeps these values (#1230). The guide's replies to
the student's messages come from callbacks whose results take the student's
user_id, and forgetting the student replaces their strings, except the agent
names, `hook`, `status` and `trigger.kind` (V44, V61), which the export reads;
the replies' and evaluations' texts become the placeholder. A result redacted
before V61 lost `hook`, `status` and `trigger.kind` too: the export still
takes it as a completed callback when `hook` and `status` hold the same
placeholder, its row is `completed` and it keeps its published messages, so
its messages and rows get their values, with `unknown` as the trigger.

`polyadic_agent_trigger` says what made the agent speak (#1226). Polyadic sends
it in each callback evaluation's `trigger.kind` (ethicapp-ai-additions#303),
and the export gives that kind verbatim, read from the row's own evaluation:
for a published message, the evaluation its `evaluationIndex` names; for an
unpublished evaluation's row, that evaluation.

| Value | Meaning |
| --- | --- |
| `session_start` | The welcome when the room's session starts. |
| `time_milestone` | A time milestone of a timed room (25, 50 or 75 % of the phase). |
| `inactivity` | A prompt after the room has been silent. |
| `mention` | A reply to a participant's `@mention` of the agent. |
| `message` | A pipeline reply to a participant's message. |
| `adaptive_window`, `window_full` | An evaluation of a window of messages (`adaptive_window` in `contentCoverage` rooms), and a guide intervention it asked for. |
| `reactive` | Without a `trigger` (an older Polyadic, or a callback stored before it sent one): the callback correlates with the `chat-message-received` job of a student message. |
| `unknown` | Without a `trigger`, any other callback: Polyadic sends both its proactive interventions and its window-event replies on the room's correlation id (#833). Also a `trigger` whose `kind` is not a lowercase identifier (`^[a-z][a-z0-9_]*$`, 64 characters at most). |

Polyadic may add kinds; they are exported as they come. Callbacks without
`trigger` export as before #1226, so earlier sessions keep their values.
`polyadic_agent_in_reply_to` still comes from the callback's job: the student
message whose `chat-message-received` job the callback correlates with, else
empty.
In a session with stored mediation decisions (#1222), the bridge also adds a
row per decision and a row per room's topic list, with their own columns
(see "Polyadic mediation decisions"), and `polyadic_agent_decision_id`.

The contract, the reader and the catalog's `report.columnPrefix` are described
in `ethicapp/backend/external-services/README.md`, "Report building".

### Student results reading

`student-results-reading` (epic #1123, #1125) is the second collecting hook,
dispatched by `registry.collectStudentResults({ sessionId, userId })` when a
student loads an activity. `publishStudentResult` only emits a socket event,
so each adapter rebuilds, from its stored callbacks, the results it published
to that student in that session. No copy of a published result is stored.

It asks the subscribed services that the session's design enables in any
phase (none when the activity was launched with its AI services off) and
that the session's pinned policy version allows; the AI Additions connection
is not required, since no service is called. Each handler is awaited under a
3-second timeout with `{ serviceId, sessionId, userId }` and a reader limited
to its own service, the session and that student. It returns
`[{ resultId, phaseId, itemInstanceId, component, payload, message, status,
publishedAt }]`: `phaseId` is a positive integer and `itemInstanceId` (#1376)
the item instance the result answers, a positive integer or `null`; no other
key is accepted, a v1 `questionId` included. The registry drops each entry
that is malformed, that cites a result its reader did not return, or that
moves a result to another phase or item instance than the stored result's,
then adds `serviceId` and orders the merged list by `publishedAt`. A
handler that fails, times out or returns something other than a list
contributes nothing and is logged; the others still answer.

The Argumentation Tutor subscribes (#1126). Its handler returns the student's
`completed` results whose `adapter_result` records the student as
`publishedToUserId`, each rebuilt from its `raw_payload` and its ids with the
function the live path publishes with, so an entry holds the `component`,
`payload`, `message` and `status` of the socket event, the event's
`resultId`, and the result's `receivedAt` as `publishedAt`. Failed results,
results whose handler never finished and results published to another
student are left out.

The contract and the reader are described in
`ethicapp/backend/external-services/README.md`, "Student results reading".

### Composing signal

The composing signal (epic #601, #654) tells a group that one of its members
or the activity's teacher is writing in its chat, and tells the chat's AI
services that a participant is still writing. It never carries draft text,
keys or input length, and it creates no job, chat message, database record or
callback. The server's names and timing are in
`ethicapp/backend/helpers/composing-signal.js`; ethicapp-student keeps its own
copy of the client timing.

Delivery is split across sub-issues of epic #601. #654 defines the contract
below, the author label helper and the ephemeral hook; the socket handlers
(#655, #1200), the clients (#656, #1007, #1200) and the Polyadic bridge
(#657) implement it.

**Socket event, client to server.** `chatComposing` on `/student` from the
group's members (#655), and on `/teacher` from the activity's teacher
(#1200):

| Event | Payload |
| --- | --- |
| `chatComposing` | `{ chatRoomId, kind }`, with `kind` `"composing"` or `"stopped"` |

A group's chat in a phase is its room (`chat_rooms`, #1373), and a client
names it by `chatRoomId`. The server drops a payload with any other field,
the v1 `{ phaseId, questionId, groupId, kind }` included (#1380), and takes
the writer from `socket.data.uid`. On every signal, without caching, it
checks that the writer is a member of the room's group (or owns its
session, for the teacher), that the room is open, and that the chat accepts
messages: the phase has
chat, is the session's current phase and the session is in progress, the
rule of `POST /chat_rooms/:id/messages`.
A phase started by the deadline runner (#1105) closes the previous phase's
chat for the next signal. Each socket may send 20 signals per minute
(`helpers/sliding-window-throttle.js`); signals over the limit are dropped
silently.

**Group notice, server to clients.** `onChatComposing` to the room
`group-<groupId>` on `/student`, to every member but the writer:

| Event | Payload |
| --- | --- |
| `onChatComposing` | `{ groupId, chatRoomId, userId, role, name, kind }` |

- `chatRoomId` is the room. Socket rooms stay per group: a group has one
  chat room per phase, and its phase is the group's own.

- `role` is `"A"` for a participant and `"P"` for the activity's teacher.
- `name` is resolved on the server by `chatAuthorLabel()`
  (`ethicapp/backend/helpers/chat-author-label.js`), with the rule of the
  student app's chat: the participant's first and last name (or their
  `name`), their `anon_mask` in an anonymous phase, or `null` when the
  client shows a translated label (the teacher, or an anonymous participant
  without a mask). A notice never carries a real name in an anonymous phase.
- A participant's notice leaves from the writer's socket, which does not
  receive it. Another socket of the writer, such as a second tab, does; a
  client ignores a notice whose `userId` is its own user.
- The teacher's notice is sent from `/teacher` to the group's room on
  `/student`, with `role` `"P"` and `name` `null`, so every member gets it
  and the teacher's sockets do not. The teacher's handler is the
  participants' one (`sockets/chat-composing.js`) with the access rule for
  the session's creator and no AI services forwarder.
- When the writer's socket disconnects while composing, the group gets
  `stopped` for each chat they were composing in.
- A client shows `composing` for 10 s unless a newer notice arrives, and
  clears it at once on `stopped`. The activity's teacher's interface shows
  no indicator.

**Client timing,** the same for both clients:

- `composing` on the first edit, and again at most every 5 s while edits
  continue;
- `stopped` once on submit, blur, 8 s without edits, navigation or unmount,
  and only after a `composing`.

A client therefore sends at most 13 signals per minute. Without a working
socket the student app polls, and no notice can reach it. The teacher
dashboard's group chat keeps this timing in
`ethicapp/teacher-app/src/dashboard/detail/chat/composingSignal.js`, which a
backend test compares with the server's names and timing
(`ethicapp/backend/helpers/__tests__/composing-signal.node-test.mjs`), and
sends nothing while the teacher socket is disconnected.

**AI services.** Participants' signals, coalesced per participant and chat
room to the first `composing`, then at most one every 12 s, and a
`stopped` only once after a forwarded `composing`, reach the
`participant-activity` hook through `registry.dispatchEphemeralHook()`.
Its audience is the services subscribed to the hook among those the phase
enables (none when the activity was launched with its AI services off) that
the session's pinned policy version allows, with a usable AI Additions
connection. Each handler receives the v2 context `{ contextVersion,
kind, sessionId, phaseId, groupId, chatRoomId, userId, receivedAt,
ttlSeconds, serviceId }` (#1373, see "Hook contexts v2"), where
`receivedAt` is the server's receipt time and `ttlSeconds` defaults to 30;
no `questionId`. A receiver counts
the participant as active until `ttlSeconds` after the last `composing`,
never past `max(receivedAt) + ttlSeconds`, treats `stopped` as advisory,
and uses the signal only for its room-level inactivity. The teacher's
signals never reach the hook. The contract is described in
`ethicapp/backend/external-services/README.md`, "Ephemeral hooks".

**Polyadic.** The Polyadic bridge (#657) declares the hook and sends each
signal to the running room of its group,
`POST /polyadic-agent/api/rooms/{room}/sessions/active/activity` (the route
of ethicapp-ai-additions#177), with
`{ kind, received_at, ttl_seconds, participant_id }` and nothing else. It
calls only rooms it created in this process and finished creating, so
activity never opens a room, and uses a 3 s timeout. A `404` means the room
is not running; other failures are logged at debug level without content
and swallowed. ConversationGuide then holds back its room-level inactivity
prompts while a participant is still writing. The details are in
`ethicapp/backend/external-services/README.md`, "Ephemeral hooks".

**Counts.** Once a minute, when there were signals, the `ethicapp` web
process logs at debug level how many it received, dropped, coalesced and
dispatched, and the Polyadic bridge's outcomes, with numbers and service ids
only (#1207). The line and its counters are described in
`ethicapp/backend/external-services/README.md`, "Ephemeral hooks".

**Single instance.** The notice reaches only the clients connected to the
same ethicapp instance, and the coalescing, the rate limit and the counts are
kept in memory. A deployment with several web instances would need a Socket.IO Redis
adapter, like the other single-instance assumptions of the phase deadline
runner and the Polyadic bridge.

## External Result Callback

External AI services call the unified callback endpoint:

```text
POST /external-services/callbacks
Authorization: Bearer <access_token>
Content-Type: application/json
```

The request body identifies the target service and carries a service-specific
payload:

```json
{
  "serviceId": "polyadic-devils-advocate",
  "eventType": "result",
  "correlationId": "optional-provider-job-or-room-id",
  "eventId": "550e8400-e29b-41d4-a716-446655440000",
  "payload": {
    "room": "ethicapp-r88",
    "evaluations": []
  }
}
```

| Field | Required | Description |
|---|---|---|
| `serviceId` | Yes | Identifier of the calling service, must match a registered service. |
| `eventType` | No | Type label for the event; defaults to `"result"`. |
| `correlationId` | No | The job UUID returned by EthicApp when the job was dispatched, or a room's room job id (`ethicapp_room_correlation_id`, #833). Without a matching job of the service, the callback is delivered only to a verified destination whose room is not bound (see above). |
| `eventId` | No | A UUID minted by the caller for this specific emission attempt. When provided, EthicApp uses `(serviceId, eventId)` as a deduplication key so that network retries of the same event are idempotent. Distinct `eventId` values on the same job are each processed independently. Omitting `eventId` falls back to terminal-state deduplication: any callback on a job that has already reached a terminal status is treated as a duplicate. |
| `payload` | No | Arbitrary service-specific data. |

Polyadic names its rooms `ethicapp-r<chatRoomId>` (#1376, see "Hook contexts
v2").

The Bearer token must be a Keycloak `client_credentials` token issued to the
calling service's dedicated Keycloak client (for example `polyadic-agent-api` or
`argumentation-tutor-api`). EthicApp validates the JWT locally using the realm
JWKS, checks issuer, expiry, audience, and clock tolerance, and then authorizes
the caller against the per-service `callbackAuth` manifest entry.

The controller dispatches the `callback-received` hook with
`dispatchServiceHook(...)`, which selects only subscribers belonging to the target
service id, and decides where the callback may publish (#815):

- First, the destination the payload names (the adapter's
  `getCallbackTarget(payload)`) is completed from the database (#1376,
  `resolveCallbackTargetReferences()` in `helpers/callback-destination.js`):
  a `chatRoomId` gives its room's session, phase and group (`chat_rooms`), an
  `itemInstanceId` its session and phase (`item_instances`), a `responseId`
  its item instance, author, session and phase (`responses`). A field the
  payload names itself must agree with those rows, and the rows with each
  other: a room, item or response of another session, phase or group is
  refused (`409`, `callback_reference_mismatch`), and so is a reference with
  no row (`409`, `callback_reference_unknown`); a failed read answers `503`.
- A callback whose `correlationId` matches a job of its service goes to the
  job's session, phase, group and user, and the item instance, response, chat
  message and chat room it recorded, even after the current policy removed
  the service. Its payload may not name another destination (`409`): each
  field it names, once completed from the database, must equal the job's, so
  a Polyadic callback on a room job that names another chat room, or a room
  of another session, is refused.
  A room job (#833) accepts repeated callbacks until its phase ends or its
  activity finishes, and is never completed by one; once closed, or once its
  phase is no longer the session's active phase, its callbacks answer `409`,
  unless a phase restart closed its chat room (see "Phase restarts" below).
  The registry closes room jobs itself when it dispatches `phase-ended` or
  `activity-finished`, before the policy and connection gate, so they close
  even when no adapter receives the hook.
- A callback whose job a phase restart cancelled, or whose job's item
  instance it superseded or chat room it closed, is accepted (`202`) and
  stored, and no handler runs (see "Phase restarts" below).
- A callback that matches no job (an older Polyadic's proactive interventions
  carry a fresh correlation id each time) is refused (`409`) when the room it
  names is bound to an open room job. Otherwise it is accepted only for the
  destination its payload names, completed from the database, when the
  session's pinned policy version allows the adapter, the phase is the
  session's active phase and its design enables the adapter, the group (or
  user) belongs to it, and the chat room it names is not closed. Otherwise
  `409`.
- A correlation id of another service's job answers `409`; a failed lookup
  answers `503`.
- Every callback is recorded `pending` and consumed by one conditional
  `UPDATE` right before its handlers run. Authorization writes nothing, so a
  `503` (even during a database outage) leaves the event pending: a retry with
  the same `eventId` is authorized and delivered again, exactly once (attempts
  that lose the claim get `202` as a duplicate). Delivered events and `409`
  refusals stay duplicates.

The handler receives that destination, not the request's values. See
`ethicapp/backend/external-services/README.md`, "Usability".

### Phase restarts

A teacher can restart the phase in progress (epic #1414). In its
transaction the restart supersedes the phase's item instances
(`item_instances.superseded_at`), closes its chat rooms
(`chat_rooms.closed_at`), opens new ones, and sets the status `cancelled`
on the `pending` and `dispatched` hook jobs of those instances and rooms
(`external_service_jobs`, V59). After it commits, it dispatches
`phase-ended` and then `phase-started` for the phase with
`reason: "restart"`, awaiting the first before the second. Nothing of the
old run may reach the new one:

- **Cancelled jobs.** `cancelled` is terminal (`TERMINAL_JOB_STATUSES` in
  `services/external-service-jobs.service.js`). A cancelled job is never
  dispatched, retried, expired or advanced: `updateJobStatus()` changes
  only a job that is not cancelled and resolves to `false` otherwise. A job
  cancelled right after its creation is not dispatched, and the outcome of a
  handler that was already running is stored as discarded (below).
- **Late callbacks.** A callback correlated with a job that is `cancelled`,
  whose item instance is superseded, or whose chat room is closed (a room
  job included, whatever its own status) is answered `202` with the shape of
  any accepted callback (`dispatched: 0`). Its target must still be the
  job's (`409` otherwise). It is stored with its payload, and no handler
  runs: no feedback reaches the student, no chat message is inserted, no
  mediation decision is stored, and the job keeps its status. A retry with
  the same `eventId` is a duplicate; a callback without `eventId` for a
  cancelled job is stored again, never dropped. The stored result
  (`external_service_results`) is `completed`, the only fitting status its
  check allows, and its `adapter_result` says why:

  ```json
  { "hook": "callback-received", "status": "discarded", "discarded": "room-closed" }
  ```

  `discarded` is `job-cancelled`, `item-superseded` or `room-closed`
  (`CALLBACK_DISCARD_REASON` in
  `services/external-service-callback-discards.js`); a cancelled job wins
  over a superseded item, which wins over a closed room. A handler already
  running when its job was cancelled stores the same record with its own
  result as `outcome`. Reports and research read `adapter_result.discarded`;
  the student results, the tutor's report columns and modes, and Polyadic's
  transcript leave discarded results out. The activity takeout lists them as
  any `completed` result, with their `adapterResult`.
- **Room jobs.** The restart's `phase-ended` closes only the live room jobs
  of the chat rooms the restart closed, and those that record no room
  (`closeRoomJobs({ closedRoomsOnly: true })`). A room job that a message
  opened for one of the new rooms before the hooks ran stays open. An
  ordinary `phase-ended` closes every room job of the phase, as before; its
  rooms stay open, so a closed room job's callbacks keep answering `409`.
- **Polyadic.** Rooms are named `ethicapp-r<chatRoomId>`, so the new rooms
  are new Polyadic rooms. The restart's `phase-ended` closes, among the
  rooms the adapter created for the phase in its process, those whose chat
  room is no longer open (all of them if the open rooms cannot be read), and
  `phase-started` creates a room for each new chat room.
- **Tutor.** The tutor's session key is
  `<sessionId>:<phaseId>:<itemInstanceId>:r<itemRevision>` (#1431), so a
  new instance always gets a new tutor session, and its first response,
  iteration 1, is analysed in it. A text correction raises the instance's
  revision, so the next response to the corrected item opens a new session
  with the corrected text, whose mode is decided again: a question whose
  claim typology was generated for the old text runs in the basic mode
  (`typology-out-of-date`). A response to the previous revision that is
  still in flight reaches the old session. A resubmission to the new
  revision finds no previous analysis there and is analysed as a first
  response (`arguments-fallback`); when that resubmission opened the
  session, its job carries the session's instantiation report, with the
  mode and its reason (#1442). A context without `itemRevision`, queued
  before #1431, keeps the key without the suffix. An ordinary `phase-ended`
  deletes the phase's tutor sessions by the `<sessionId>:<phaseId>:`
  prefix, of every revision. A restart's `phase-ended` deletes only the
  sessions of item instances that are no longer current (`superseded_at`
  set), at every revision and with or without the suffix, so a participant
  who answered a new instance before it ran keeps that session; when the
  current instances cannot be read, it deletes them all. Each entry of its
  result's `atsSessions` names the session's `itemInstanceId` and
  `itemRevision` (`null` for a key without one).

ethicapp-ai-additions needs no change: the services see new room names and
new item instance ids, and the callbacks they send for the old ones are
kept.

Current callback controller:

```text
ethicapp/backend/controllers/external-services.js
```

The adapter is responsible for sanitizing the external payload. The registry only
routes and records the resulting callback entry for PoC inspection.

Adapters subscribe to `callback-received`:

```js
export async function register({ service, subscribe, publishStudentResult }) {
  subscribe("callback-received", async (context, { callback }) => {
    // context.serviceId, context.eventType, context.correlationId, context.eventId
    // context.requestPayload contains the caller's payload
    // context.auth contains the normalized Keycloak auth context
    await publishStudentResult({
      // The callback's trusted destination (#815, #1376).
      userId: context.userId,
      sessionId: context.sessionId,
      phaseId: context.phaseId,
      itemInstanceId: context.itemInstanceId,
      // The stored callback this result comes from (#1126).
      resultId: context.resultId,
      documentSchema: "student-result/v1",
      document: {
        schemaVersion: "student-result/v1",
        locale: "en-US",
        title: "Feedback on your argument",
        sections: [{
          kind: "bullets",
          items: ["Your argument has a clear claim and one supporting reason."]
        }]
      }
    });
  });
}
```

The backend sends this payload to the student namespace through the
`onExternalServiceResult` websocket event. The current PoC targets a user room
named `user-{uid}`. The event is not stored or replayed: an adapter that
publishes from a callback rebuilds the result from the stored callback through
the `student-results-reading` hook (see "Student results reading").

`publishStudentResult` checks the document against its schema and the
service's declaration before it sends it; see "Student result documents".
A result about one item names its item instance (`itemInstanceId`, #1376);
the event carries `sessionId`, `phaseId`,
`itemInstanceId`, `resultId`, `message` and `status` next to the document.

An adapter that publishes from a `callback-received` handler adds
`resultId: context.resultId`, the id of the stored callback in
`external_service_results`, to its payload, and the event carries it
unchanged. The `student-results-reading` entries rebuilt from that callback
carry the same id, so the student app can show each result once whether it
arrived by the event or was loaded with the activity (#1128). The tutor
adapter sends it (#1126). The development mocks publish without a stored
callback and send none.

Adapters can publish a chat message back into EthicApp through
`publishGroupChatMessage(...)`. This helper saves the message as a
`chat_messages` row of a room, authored by the service's agent
(`external_agent_id`, #1373), as `POST /chat_rooms/:id/messages` does, and
emits the same teacher/student websocket refresh notifications. The room is
the payload's `chatRoomId` (#1376), read by id; `phaseId`, `groupId` and
`sessionId`, when given, must be that room's. Without `chatRoomId`, the open
room of `phaseId` and `groupId`, which phase start opened (#1371). A closed
room refuses the message. An agent's message dispatches no
`chat-message-received` hook.

```js
export async function register({ subscribe, publishGroupChatMessage }) {
  subscribe("chat-message-received", async (context) => {
    await publishGroupChatMessage({
      chatRoomId: context.chatRoomId,
      parentId: context.chatMessageId,
      content: "Mock chat agent reply."
    });
  });
}
```

A room stays open when its phase ends (only a restart sets `closed_at`), so
an agent may still publish into an ended phase's room, as before #1376.

Adapters can subscribe to the activity-lifecycle hooks to prepare or clean up
provider-side state. These are broadcast (fire-and-forget) to the services
enabled for the relevant phase:

```js
export async function register({ service, subscribe, callback }) {
  subscribe("activity-started", async (context) => {
    // context.sessionId, context.phaseId (the first phase entered)
    // Warm up / allocate any provider resources for the activity here.
  });

  subscribe("activity-finished", async (context, { callback }) => {
    // context.sessionId, context.phaseId (the last active phase)
    // Release provider sessions / flush state here.
    await callback({
      serviceId: service.id,
      hook:      "activity-finished",
      status:    "completed",
      payload:   { sessionId: context.sessionId },
    });
  });
}
```

Chat-agent identity is modeled through `external_service_agents`. When an adapter
publishes a group chat message, EthicApp creates or updates the agent row using
the adapter service id and stores the chat message with `external_agent_id`.
Transcript queries then return `author_role: "external_service"` and the agent
display name, so students can distinguish agent messages from professor messages.

The agent row is shared by every agent of a service, and its display name is
the latest one published. A message published while a `callback-received`
handler runs is linked to that callback's `external_service_results` row
instead: the handler passes `resultId: context.resultId` to
`publishGroupChatMessage(...)`, and the message stores it in
`external_service_result_id` (#947). The activity reports read the agent of
each message, and the job the callback answered, from the linked result. See
`ethicapp/backend/external-services/README.md` ("Available Hook Publishers").

A service may name its agent differently in each room, as Polyadic does with
the guide's nickname or its locale default (#1026). The adapter passes that
name as the message's `authorName` and records it in its handler's result
(`publishedMessages[].displayName`); the agent row keeps the canonical name.
The live notification carries `authorName`, and the chat transcripts (the
group chat route for students and teachers, and the semantic differential
report's `name` column) read it from the linked result
(`ethicapp/backend/helpers/external-agent-author.js`). Messages published
before #1026, outside a callback, or from a result of an anonymized student,
whose strings the erasure redacts (V31), show the agent row's name.

The `mock-chat-agent` adapter uses the external mock service to produce messages
like:

```text
dessecorp egassem (17)
```

where the text is the processed chat message and the number is its character
count. The adapter falls back to an in-process response if the external mock
service is unavailable.

## Frontend Architecture

The teacher design editor loads the services that work on student responses or
group chats from:

```text
GET /external-services?scope=response&scope=chat
```

Frontend client: `ethicapp/teacher-app/src/designs/api/externalServicesApi.js`,
which the design editor, the launch wizard and the case pages (with
`scope=case`, for the analysis options and tabs) use.

Design editor integration:

```text
ethicapp/teacher-app/src/designs/editor/phase/ServicesSection.jsx
ethicapp/teacher-app/src/designs/editor/phase/ServiceSettingsForm.jsx
```

The editor initializes each phase with
(`ethicapp/teacher-app/src/designs/editor/phase/phaseExternalServices.js`):

```json
{
  "externalServices": {
    "enabledServiceIds": [],
    "configurations": {}
  }
}
```

When a teacher enables a service for a phase, the service id is added to
`phase.externalServices.enabledServiceIds`. That configuration is saved as part
of the design JSON. Per-service settings go in `configurations` (see "Design
Schema"); turning a service off keeps them.

Settings form (#732): when an enabled service has a capability descriptor, the
editor shows its fields below the service, in the UI language
(`ethicapp/teacher-app/src/designs/editor/phase/ServiceSettingsForm.jsx`, over
`ethicapp/teacher-app/src/designs/model/serviceConfigurationForm.js`):

- one control per field: a select for `enum`, a number input for `integer` and
  `number`, a checkbox for `boolean`, a text input or textarea for `text`;
  grouped by `group`, ordered by `order`, with the description as help text;
- defaults show as placeholders; only values the teacher sets are stored, and
  "Use default" removes a value;
- deprecated fields and enum values are offered only while a design stores
  them;
- fields of the descriptor's `advanced` group (`display.group`, recognized in
  any letter case and as the service's Spanish translation, such as
  "Avanzado" or "Opciones avanzadas") are technical settings, such as the
  tutor's `evaluation_rubric` (#1214, ethicapp-ai-additions#275). They come
  last, in one section hidden behind an "Advanced options" ("Opciones
  avanzadas") link, which opens by itself when one of them has an error or a
  lifecycle notice, for example a design that stores the deprecated `v12`
  rubric. The read-only views list an advanced setting only when the design
  stores a value for it;
- lifecycle notices (#733) for stored values, matching the server's save
  warnings (#731): a deprecated field or value says so and offers a switch to
  its `superseded_by` replacement; a retired enum value stays visible in the
  select, flagged with the default the service applies instead; a value that
  breaks a current rule says the service may refuse it; settings the
  descriptor no longer defines are listed with a "Remove" button. Notices never
  block saving;
- values are checked as the teacher types with the server's rules
  (`common/modules/service-configuration-rules.js`); errors block saving, and
  the server's field errors (#731) show next to their fields;
- when the service does not respond, a notice lists the stored values, which
  are kept unchanged;
- a launched design's settings can be edited like any other's: each activity
  runs the snapshot of the design it was launched with (#1368);
- services that use a language model carry a notice.

The design viewer shows the same settings read-only (#757):
`ethicapp/teacher-app/src/designs/viewer/PhaseServicesSummary.jsx` lists, below each
phase that enables services, each service's name and its settings in the UI
language, with defaults marked and the editor's lifecycle notices. When a
service does not respond, or is not available in the installation, the view
shows a notice and the stored settings as `key: value`. Phases without
services show nothing.

The student frontend listens for `onExternalServiceResult` in:

```text
ethicapp-student/frontend/src/pages/session-detail/hooks/useActivityRealtimeSync.js
```

Received results are shown by:

```text
ethicapp-student/frontend/src/components/session-detail/external-services/ExternalServiceResultPanel.jsx
```

The activity page also loads the published results from the student route
(see "Student results reading" in `ethicapp/backend/external-services/README.md`):
when the activity opens, after a phase transition, after the socket
reconnects (#1128) once the student's room is joined again (#1108), and from
the view's "Update activity" action (#626). It merges them with the socket events by `resultId`, so a
result shows once whichever source brings it first; an event without
`resultId` keeps an id made in the browser. A load never removes a result
already shown, the answer of an older load never replaces a newer one, and a
failed load leaves the page as it was. A response whose result was loaded
before its event shows no processing state. The pure logic lives next to the
page, under `ethicapp-student/frontend/src/pages/session-detail/`:
`externalServiceResults.js` (merge), `externalResultsLoading.js` (load
triggers and ordering) and `externalResultsExpansion.js` (collapsing).

The socket's rooms (session, student and group) are joined when the activity
opens and again after every reconnect, since the server forgets a dropped
connection's rooms (`activitySocketRooms.js`, #1108). While the socket is
down, `realtimeFallback.js` keeps the view current (#626): it shows a notice
once the outage lasts 8 seconds, probes the activity every 15, 30 and then 60
seconds (±20%) and when the page becomes visible or focused, reloads it when
the probe sees a new status or phase, and reloads it again on reconnect. The
probe reads the activity's descriptor and the cached `full_state`, which the
server flushes when a phase starts or the activity ends, so it flushes no
cache itself. The "Update activity" button updates the activity on demand,
for students who cannot reload the page, as inside an LMS iframe. It probes
first and flushes the server's caches only when the status or phase changed
(those caches are shared by the session's students), then stays disabled for
10 seconds saying the activity is up to date (3 seconds after a failure), so
repeated clicks cost one update. A failed reload keeps the activity on
screen. The Socket.IO client keeps retrying, at most once every 30 seconds
(±50%).

Each phase tab shows its own results, newest first. The newest result of the
current phase is expanded and the others are collapsed; the student can
expand or collapse any of them with its header button. Results cannot be
dismissed, and the expanded state is page state only, so a reload starts
from the defaults again.

Each result names its document schema in its `component`, as
`{ "documentSchema": "student-result/v1" }`, and the student app renders it
with its own renderer for that schema, the generic one for
`student-result/v1` (see "Student result documents"). The student app loads
no code from a service. Until the tutor adapter publishes documents (#1133),
the panel also resolves the tutor's legacy `componentId` against a local
registry.

## Student result documents

A result that an AI service shows to a student is a `student-result/v1`
document (epic #1124). The service writes it, EthicApp checks it against the
schema and against the service's declaration, and the student app renders it
with its own code, chosen by the document's schema. A new service with output
for students therefore needs no change in the student app, and the student
app loads no code from services.

ethicapp-ai-additions owns the contract: the schema is
`shared/schemas/student-result.v1.schema.json` in that repository (JSON Schema
draft 2020-12, `$id`
`https://github.com/EthicApp-Development/ethicapp-ai-additions/schemas/student-result/v1`),
and its `README.md` explains it in the "Student Result Document" section.
EthicApp keeps a verbatim copy of the schema and its examples in
[`canonical-schemas/ai-additions/`](canonical-schemas/ai-additions/README.md),
whose README names the commit it was copied from and how to update it.
`npm run test:schemas` validates the examples against the copy. The examples
include the Argumentation Tutor's analysis and comparison in both locales, a
minimal document and a document with a section of an unknown kind.

### Document fields

| Key | Required | Format | Meaning |
| --- | --- | --- | --- |
| `schemaVersion` | yes | `"student-result/v1"` | The schema of the document. |
| `locale` | yes | `es-CL` or `en-US` | Language of every text in the document. |
| `title` | yes | single-line plain text, up to 120 characters | Heading of the result. It never names the service (#591). |
| `summary` | no | plain text, up to 2,000 characters | Short message under the title. |
| `overview` | no | Markdown subset, up to 4,000 characters | How the service evaluated the student's work, shown as help above the sections. |
| `status` | no | `complete`, `partial` or `unavailable` | `complete` (the default) when the document holds the whole result; `partial` when some parts could not be produced and the texts say which; `unavailable` when the service could not produce the result and `summary` says so. |
| `sections` | yes | up to 20 sections | The body, rendered in order. It may be empty. |

Each section has a `kind`, an optional `title` (single-line plain text, up to
120 characters) and the fields of its kind:

| Kind | Fields | Rendering |
| --- | --- | --- |
| `criteria` | `items`: 1 to 12 criteria, each with `key` (`^[a-z][a-z0-9_-]*$`, up to 64 characters, unique in the section, never shown), `label` (single line, up to 80), `value` (single line, up to 120) and optionally `score`, `minScore`, `maxScore` (numbers) and `description` (Markdown subset, up to 2,000). | The label and value of each criterion. A criterion with a `description` opens it on demand. |
| `bullets` | `items`: 1 to 12 plain-text strings, up to 1,000 characters each. | A bulleted list. |
| `text` | `text`: plain text, up to 10,000 characters. | A block of text, such as the student's own answer. |
| `comparison` | `items`: 1 to 12 items, each with `label` (single line, up to 80), `before` and `after` (plain text, up to 500 each), and optionally `key` (the key of the criterion it compares) and `trend` (`improved`, `unchanged` or `declined`). | Each label with its earlier and later result, styled by `trend` when present. |

A criterion's `value`, such as `2 of 3` or `Against`, is what the student
always sees, and it makes sense alone. `score`, `minScore` and `maxScore` let
a renderer draw a meter: `maxScore` requires `score`, `minScore` requires
`maxScore` and defaults to `0`. Two rules are beyond JSON Schema: criterion
keys are unique within a section, and a criterion with `maxScore` has
`minScore < maxScore` and `minScore <= score <= maxScore`. Services check them
with `ethicapp_ai_capabilities.validate_student_result()` before publishing.
The schema copy in EthicApp does not express them, so the backend checks them
next to the schema, with the same codes (`duplicate_criterion_key`,
`score_out_of_range`), and both sides refuse the same documents.

### Text formats

Every text is plain text except `overview` and a criterion's `description`,
which use a Markdown subset.

- **Plain text:** shown character for character, with no markup interpreted,
  so `**`, `<b>` or `&amp;` appear literally. A line feed is a line break.
  Required texts contain at least one character other than whitespace.
- **Single-line plain text** (`title`, section titles, labels, criterion
  values): plain text without carriage returns or line feeds.
- **Markdown subset:** paragraphs separated by a blank line, a single line
  feed as a line break, `**bold**` and `*italics*`, bulleted lists (`- `) and
  numbered lists (`1. `) one level deep, and backslash escapes of ASCII
  punctuation. Headings, links, autolinks, images, code, blockquotes, tables,
  horizontal rules, HTML tags and entities show as plain text. In the student
  app, which already depends on `markdown-it`, the subset is
  `markdownit('zero', { breaks: true }).enable(['list', 'emphasis', 'newline', 'escape'])`,
  with `html`, `linkify` and `typographer` off.

The service writes every text in the activity's language: EthicApp sends the
activity's locale with each request, and `locale` records the language of the
answer (`es-CL` for EthicApp's `es_CL`, `en-US` for `en_US`). Renderers mark
the document with that language (the HTML `lang` attribute) and write their
own interface text inside the document, such as the label of the control
that opens a description, in that language too, so the student reads one
result in one language (#1169). A document without a supported `locale` gets
that text in the student app's language. Text around the document, such as
the result panel's controls, stays in the student app's language.

### Strict objects and the extension point

The document, the sections of the four known kinds and their items are
closed (`additionalProperties: false`). A key the schema does not define makes
the document invalid. This catches misspelled keys and keeps data meant for
teachers, such as the tutor's `claimTypeId`, `tutorMode` or `evidenceFactIds`,
out of the student's browser.

A section of any other kind needs only a `kind` in kebab case
(`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`): the schema accepts it with any other fields
and renderers skip it. Unknown section kinds are the only extension point of
v1. A later revision of the schema can add a kind, and older renderers keep
showing the rest of the document. Every other addition (a key, a locale, a
`status` value, a looser limit) is a schema change that reaches EthicApp's
copy before a service emits it, and a change that makes a valid v1 document
invalid needs `student-result/v2`.

### Student output declaration

A service declares the documents it publishes to students in the optional
`student_outputs` array of its capability descriptor
(`shared/schemas/capability-descriptor.v1.schema.json` in
ethicapp-ai-additions; the descriptor's `contract_version` stays `"1"`):

```json
"student_outputs": [
  {
    "id": "argument-feedback",
    "document_schema": "student-result/v1",
    "scopes": ["response"],
    "display": {
      "label": "Argument feedback",
      "description": "Feedback on each argument a student submits."
    }
  }
]
```

- `id`: stable identifier in kebab case, up to 64 characters, unique in the
  descriptor.
- `document_schema`: the schema of the documents, `student-result/v1`.
- `scopes`: the manifest scopes in which the documents reach students, one or
  more of `response` and `chat`. The `case` and `design` scopes serve teachers
  and are outside the declaration.
- `display.label` and `display.description`: text for teachers and operators,
  localized like field labels.

The declaration is a validation contract: EthicApp refuses a document whose
schema the service did not declare for the scope it is published in. A
descriptor without `student_outputs` declares no output. Unknown keys inside
an entry are ignored, as elsewhere in the descriptor.

A development adapter (`development: true` in
`ethicapp/backend/external-services/manifest.json`) requires no AI Additions
service and links no descriptor, so it declares its outputs in its catalog
entry (#1134), in the normalized form of the entries above:

```json
"studentOutputs": [
  {
    "id": "mock-review",
    "documentSchema": "student-result/v1",
    "scopes": ["response"],
    "label": "Mock review",
    "description": "Development review of each response a student submits."
  }
]
```

EthicApp reads that declaration only for a service that links no
descriptor. A production adapter that declares `studentOutputs` rejects the
catalog at startup: a production service's declaration is the one its
descriptor publishes. `ethicapp/backend/external-services/README.md`,
"Student result documents", has the validation rules.

### Publishing a document

An adapter publishes a document through `publishStudentResult(...)`, which
emits it to the student as `component: { documentSchema: "student-result/v1" }`
with the document as `payload`. The socket event and the entries the
`student-results-reading` hook rebuilds carry the same pair:

```json
{
  "resultId": "3f0c9a52-6b1e-4d2a-9c4e-2f5b8e7d1a90",
  "component": { "documentSchema": "student-result/v1" },
  "payload": {
    "schemaVersion": "student-result/v1",
    "locale": "en-US",
    "title": "Feedback on your response",
    "sections": [{ "kind": "text", "text": "Your response was received and reviewed." }]
  }
}
```

The backend enforces this contract (#1131):

- `publishStudentResult` accepts `{ documentSchema, document }` next to the
  ids, and emits the pair above with those ids only;
- the document must validate against the copy in
  `canonical-schemas/ai-additions/` and its two integrity rules, and the
  service must declare its schema in `student_outputs` for the scope the
  document is published in. `publishStudentResult` and the
  `student-results-reading` hook publish in the `response` scope; `chat` is
  reserved for documents shown in a group chat, which no publisher emits yet;
- a document that fails either check is logged, with ids, codes and paths
  only, and not published, and results rebuilt through
  `student-results-reading` go through the same checks;
- a live publication refreshes the service's declaration when the cached one
  is older than ten minutes. A rebuild never waits for the service: it uses
  the last declaration the process fetched, which survives an outage and a
  change of the AI Additions connection, and refreshes it in the background.
  Until the process has fetched the service's descriptor once, its documents
  are refused;
- a development adapter, which links no descriptor, is checked against the
  `studentOutputs` of its catalog entry (see "Student output declaration");
  the development mock publishes its documents that way (#1134);
- the `component` path of the legacy result descriptor keeps working until
  the tutor adapter publishes documents (#1133).

`ethicapp/backend/external-services/README.md`, "Student result documents",
describes the argument, the checks and their log lines.

### Rendering in the student app

The student app (#1132) renders `student-result/v1` with one generic
renderer: the title, summary and status, the overview above the sections, and
each known section kind in order. Sections of an unknown kind are skipped. A
criterion with a `description` has a help control that opens the description
next to the criterion on a tap, a click, Enter or Space, and closes it with
the same control or Escape; it works without hover at 360 px and announces
its state to screen readers. The overview and descriptions go through the
restricted `markdown-it` setup above, and every other field is rendered as
text.

The result panel resolves the renderer from `component.documentSchema`
through an allowlist in the student app's code, where `student-result/v1`
maps to the generic renderer. During the transition it then tries the legacy
`componentId` registry. A result whose schema is not in the allowlist shows a
neutral notice. The renderer is chosen by the document's schema alone, so the
student cannot tell which service produced a result (#591).

### Adding a specialized renderer

A service whose results need a view that the generic renderer cannot give
gets a renderer in the student app's allowlist, keyed by a document schema.
The student app never loads code from a service, so the renderer is student
app code, reviewed and released with EthicApp.

First check whether a new section kind of `student-result/v1` is enough. A
kind is added to the schema in ethicapp-ai-additions, copied here, and taught
to the generic renderer; older renderers skip it, so every service can use
it. A separate document schema is for results whose shape differs from a
titled list of sections.

To add a renderer for a new document schema, such as `<name>/v1`:

1. Define the schema and its examples in ethicapp-ai-additions
   `shared/schemas/`, explain it in that repository's README, and add the
   schema's name to the `document_schema` values that
   `capability-descriptor.v1.schema.json` accepts in `student_outputs`.
2. Copy the schema and its examples into `canonical-schemas/ai-additions/`
   with the steps of its README, and add a schema test like
   `canonical-schemas/__tests__/student-result-v1.schema.node-test.mjs`.
3. Add the schema to `DOCUMENT_SCHEMAS` in
   `ethicapp/backend/services/student-result-documents.js`, with its
   integrity rules, so its documents are checked against the copy and are not
   refused as unknown.
4. Write the renderer component in the student app, add an entry for the
   schema to the allowlist in
   `ethicapp-student/frontend/src/components/session-detail/external-services/resultRenderers.js`,
   and map the renderer id to the component in `ExternalServiceResultPanel.jsx`
   next to it. The renderer treats every text as plain text
   except the fields its schema marks as Markdown, which go through the
   restricted `markdown-it` setup; it sets `lang` from the document's
   `locale`, writes its interface text through the student app's locales in
   the document's language (`resultLabelLocale` in `studentResultDocument.js`),
   and inserts no HTML from the document.
5. Cover the renderer with node tests that render the copied examples,
   including their Markdown and their unknown parts, and add screenshots at
   360 px and 1366 px in both locales to the pull request.
6. Declare the schema in the service's `student_outputs`, and only then
   publish documents of it.

Removing a renderer from the allowlist makes the results of that schema show
the neutral notice, including results rebuilt from earlier callbacks.

## Design Schema

Designs are `ethicapp-design/v2` documents (epic #1321):

```text
canonical-schemas/design/ethicapp-design-v2.schema.json
```

`canonical-schemas/design/README.md` describes the whole document. Each phase
may hold an `externalServices` object with the phase's AI service settings:

```json
{
  "key": "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e6f",
  "mode": "team",
  "items": [
    {
      "key": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
      "type": "semantic-differential",
      "definitionSchema": "semantic-differential/v1",
      "definition": { "q_text": "Should the company disclose the defect?" }
    }
  ],
  "externalServices": {
    "enabledServiceIds": ["polyadic-devils-advocate"],
    "configurations": {
      "polyadic-devils-advocate": { "pipeline_type": "devilsAdvocate", "llm_tier": "basic" }
    },
    "contextItemKeys": ["0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"]
  }
}
```

The phase is abridged: a v2 phase requires every setting listed in the
design README, and a semantic differential definition every field of
`semantic-differential/v1`.

- `externalServices` and each of its fields are optional, and the object is
  closed: another field makes the design invalid.
- `enabledServiceIds` contains unique catalog service ids.
- `configurations` (#729) maps catalog service ids to the settings of the
  service in the phase: capability descriptor field keys with scalar values
  (string, number, boolean or null). A configuration for a service that is
  not in `enabledServiceIds` is kept but ignored, so turning the service off
  and on again keeps the teacher's values. Duplicating a design copies it.
- `contextItemKeys` (roadmap #1294, decision 6) names, by item key, the items
  of this phase the agents of its enabled services receive as context. Each
  key must be an item of the same phase (the `context-item-not-in-phase`
  rule). A missing or empty list means every item of the phase. The v1 to v2
  upgrade writes every item's key, and the design editor offers the
  choice (#1329, `ContextItemsPicker.jsx` in React since #1561). At runtime the room-related hook contexts carry the
  resolved list (see "Hook contexts v2").
- Items name their type and definition schema; the types are in
  `canonical-schemas/items/`. A service's `supportedItemTypes` in the catalog
  names the same type ids.

Launching an activity copies the design into the activity's snapshot (epic
#1364), and the runtime reads the phase's `externalServices` from that copy.
`canonical-schemas/ethicapp-v1.schema.json` remains the legacy schema until
every stored design is converted at the cutover.

`npm run test:schemas` validates the schema rules, the key rules and the
canonical seeds.

## Inbound Callback Authentication

EthicApp validates inbound callback Bearer tokens as a resource server against the
same Keycloak realm used for outbound authentication. The middleware reads JWKS
from the realm endpoint, caches keys for 5 minutes, and refreshes on unknown `kid`
to handle key rotation.

Authorization policy for each service is declared in `manifest.json`:

```json
{
  "id": "polyadic-devils-advocate",
  "callbackAuth": {
    "allowedClientIds": ["polyadic-agent-api"],
    "requiredRoles": []
  }
}
```

EthicApp checks that the authenticated `azp` (client id) is listed in
`allowedClientIds` and that any `requiredRoles` appear in the token's
`realm_access.roles`. A `serviceId` from the request body that does not match
an allowed client returns `403`.

Environment variables for inbound authentication:

| Variable | Purpose |
| --- | --- |
| `EXTERNAL_SERVICES_CALLBACK_AUTH_ENABLED` | Set to `false` to disable auth in development. Defaults to `true`. |
| `EXTERNAL_SERVICES_CALLBACK_AUTH_AUDIENCE` | Expected `aud` claim. Defaults to `ethicapp-ai-services` (the audience injected by the Keycloak mapper in AI Additions). Leave empty to skip audience check. |
| `EXTERNAL_SERVICES_CALLBACK_AUTH_CLOCK_TOLERANCE_SECONDS` | Clock skew tolerance. Defaults to `30`. |

The issuer and JWKS URL derive from the AI Additions connection (see "AI
Additions and Keycloak"). Without a connection, callbacks are rejected with
`503` and `code: "not_configured"`.

## Current Limitations

- Student websocket targeting currently relies on a PoC user room joined from the
  frontend client.
- Adapter payload sanitization is service-specific and intentionally minimal in
  the mock adapter.

## Recommended Next Steps

- Define adapter capability metadata for teacher-facing configuration beyond a
  simple enabled/disabled checkbox.
- Add integration tests for service loading, hook dispatch filtering, callback
  routing, and mismatched `serviceId` rejection.
