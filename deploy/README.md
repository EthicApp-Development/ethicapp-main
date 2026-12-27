# EthicApp Deployment Configuration Contract

`env.contract.yml` is the canonical environment-variable contract for EthicApp.

Deployment repositories should consume this file from the same git tag as the Docker images being deployed. The deployment repository should provide environment-specific values and secrets, then render the concrete `.env` files required by Docker Compose or the target runtime.

Recommended deployment flow:

1. Select an EthicApp release tag.
2. Fetch `deploy/env.contract.yml` from that tag.
3. Validate the deployment environment values against the contract.
4. Render runtime-specific `.env` files from the contract projections.
5. Deploy the images built from the same release tag.

For partial releases, keep an explicit deployment manifest in the deployment
repository. Use [`deployment.manifest.example.yml`](./deployment.manifest.example.yml)
as the starting format: pin the contract source ref/revision, every project
image, and external images such as PostgreSQL and Redis. The contract should come from the
source ref that reflects the deployed runtime contract, not from the newest tag
by date.

The contract distinguishes:

- `secret: true`: values that must come from a secret manager or protected deployment store.
- `phase: build`: values required while building artifacts.
- `phase: runtime`: values required when containers start.
- `phase: build-and-runtime`: values needed in both places.

All `VITE_*` variables are public frontend variables. They must never contain secrets.

## AI Services

Whether an installation uses AI, where AI Additions is, which AI services are
allowed and which of their adapters are switched off are data that operators
edit in the management console
(`/mng/ai-services`, epic #810). Deployments provide only the AI Additions
client credentials. The full operator guide, with the console steps and the
pinning rules, is
[AI Services (AI Additions)](../INSTALL.md#ai-services-ai-additions) in
`INSTALL.md`; the dispatch gate and callback rules are in
[`EXTERNAL.md`](../EXTERNAL.md).

The `ethicapp` image ships a single adapter catalog
(`/app/backend/external-services/manifest.json`, #812). Deployments do not
select or edit it. Mock adapters register only with
`EXTERNAL_SERVICES_DEVELOPMENT_ADAPTERS=true`, which only the local
development Compose file sets; leave it unset or `false` in deployments.

What a deployment target sets in each scenario:

| Scenario | `ethicapp` values | AI Additions values | After deploying |
| --- | --- | --- | --- |
| No AI (default) | None of the `AI_ADDITIONS_*` variables are needed. | No AI Additions deployment. | Nothing. Check the runbook in `INSTALL.md`, "Installation without AI". |
| AI Additions on the same Docker host or network | `AI_ADDITIONS_KEYCLOAK_CLIENT_ID`, `AI_ADDITIONS_KEYCLOAK_CLIENT_SECRET` (via the secret store), `AI_ADDITIONS_KEYCLOAK_REALM`; `extra_hosts` or a shared network so `ethicapp` resolves AI Additions. | `KEYCLOAK_PUBLIC_URL`, `*_ETHICAPP_CALLBACK_URL` pointing at EthicApp's `/external-services/callbacks`. | In the console: connection with a Docker-internal `base_url`, plus `keycloak_public_url` = AI Additions' `KEYCLOAK_PUBLIC_URL` when it is not `base_url/keycloak`; test; allow services; save a version. |
| AI Additions on a separate host | The same client credentials. | HTTPS in front of its NGINX; `KEYCLOAK_PUBLIC_URL` = its public HTTPS URL plus `/keycloak`; `*_ETHICAPP_CALLBACK_URL` = `https://<ethicapp-host>/external-services/callbacks`. Both hosts must reach each other over HTTPS. | Connection with the HTTPS `base_url`; test; allow services; save a version. |
| Upgrade from environment-configured AI | Delete the removed variables listed below; keep the client credentials. | A release that serves the catalog (`ai-catalog`). | V22 to V24 run. Policy version 1 allows nothing, so running sessions lose AI for good and only activities launched after a policy is saved use it. Configure the connection and save a policy as above. |

Removed from the contract with no fallback, so delete them from every target
and from the deployment repository's environment files when moving to a
release from epic #810: `AI_ADDITIONS_BASE_URL`,
`AI_ADDITIONS_KEYCLOAK_BASE_URL`, `AI_ADDITIONS_KEYCLOAK_TOKEN_URL`, the three
`AI_ADDITIONS_*_API_BASE_URL`, `EXTERNAL_SERVICES_CALLBACK_AUTH_ISSUER`,
`EXTERNAL_SERVICES_CALLBACK_AUTH_JWKS_URL` and `EXTERNAL_SERVICES_MANIFEST`.
A validator that rejects undeclared variables, such as `ethicapp-deployment`'s
`scripts/validate-env.sh`, fails on a target that keeps one of them. The
post-deploy console steps are part of the release and belong in its session
record.

## reCAPTCHA Enterprise

The recommended reCAPTCHA provider for `auth-backend` and `management-console`
is Enterprise:

```bash
RECAPTCHA_ENABLED=true
RECAPTCHA_PROVIDER=enterprise
RECAPTCHA_ENTERPRISE_PROJECT_ID=your-google-cloud-project-id
RECAPTCHA_ENTERPRISE_API_KEY=change-this-in-production
VITE_RECAPTCHA_SITE_KEY=your-public-enterprise-site-key
```

`RECAPTCHA_PROVIDER` and `VITE_RECAPTCHA_SITE_KEY` are public runtime frontend
configuration. `RECAPTCHA_ENTERPRISE_API_KEY` is a backend-only secret and
should be restricted to the reCAPTCHA Enterprise API where possible.

Without billing, reCAPTCHA Enterprise allows 10,000 assessments per calendar
month per Google Cloud project. The `CreateAssessment` API fails closed with
HTTP `429 Resource Exhausted` when quota is exhausted, so production operators
should enable billing or quota monitoring if traffic might exceed the free
quota.

`RECAPTCHA_PROVIDER=classic` remains supported for transition or rollback only:

```bash
RECAPTCHA_PROVIDER=classic
RECAPTCHA_SECRET_KEY=your-classic-secret
RECAPTCHA_VERIFY_URL=https://www.google.com/recaptcha/api/siteverify
```

Use service-specific session secrets where the contract provides them. For
example, `auth-backend` uses `AUTH_SESSION_SECRET` for `auth.sid`, while
`management-console` uses `MNG_SESSION_SECRET` for `ethicapp.mng.sid`. These
values do not need to match. `SESSION_SECRET` remains a shared fallback for
legacy-compatible services, not the preferred production setting.

## Browser Session Policy

Browser authentication uses opaque, Redis-backed Express sessions issued by
`auth-backend`. The browser receives only the signed `auth.sid` cookie; session
contents remain server-side in the application Redis. Production deployments
should use `REDIS_APP_*` for this Redis role and keep it separate from
`REDIS_CACHE_*`.

`auth-backend` enforces role-aware idle and absolute timeouts:

| Role | Idle timeout variable | Default | Absolute timeout variable | Default |
| --- | --- | --- | --- | --- |
| Administrator (`S`) | `AUTH_SESSION_ADMIN_IDLE_TIMEOUT_MS` | `7200000` ms (2 hours) | `AUTH_SESSION_ADMIN_ABSOLUTE_TIMEOUT_MS` | `28800000` ms (8 hours) |
| Professor (`P`) | `AUTH_SESSION_PROFESSOR_IDLE_TIMEOUT_MS` | `604800000` ms (7 days) | `AUTH_SESSION_PROFESSOR_ABSOLUTE_TIMEOUT_MS` | `2592000000` ms (30 days) |
| Student (`A`) | `AUTH_SESSION_STUDENT_IDLE_TIMEOUT_MS` | `86400000` ms (24 hours) | `AUTH_SESSION_STUDENT_ABSOLUTE_TIMEOUT_MS` | `604800000` ms (7 days) |

Sessions renew on protected browser traffic through NGINX `auth_request`.
`auth-backend` updates the session's last-seen timestamp and emits a refreshed
`Set-Cookie`; NGINX propagates that cookie to the browser. Renewal is throttled
by `AUTH_SESSION_TOUCH_INTERVAL_MS`, which defaults to `300000` ms (5 minutes)
and is capped internally at half of the role idle timeout to avoid excessive
session-store writes.

`AUTH_SESSION_COOKIE_MAX_AGE_MS` and `AUTH_SESSION_TTL_SECONDS` are upper bounds
for the auth session cookie and Redis key lifetime. Their defaults are
`2592000000` ms and `2592000` seconds, matching the longest default absolute
timeout. Role-aware idle and absolute checks can invalidate an auth session
earlier than those storage-level limits.

Password reset, administrator password rotation, user role changes, disabling a
user, and similar account-sensitive changes increment `users.session_version`.
Every authenticated request compares the session's stored version with the
current user record. A mismatch destroys the old session and returns `401`, so
existing browser sessions are revoked even if their Redis TTL has not expired.

`management-console` also has its own local application cookie,
`ethicapp.mng.sid`. This cookie stores management-console-local state such as
CSRF data and the user identity hydrated from the auth proxy. It is not the
primary authentication session; authenticated access still depends on
`auth-backend` and NGINX `auth_request`. Configure this local cookie with:

| Variable | Default | Purpose |
| --- | --- | --- |
| `MNG_SESSION_COOKIE_NAME` | `ethicapp.mng.sid` | Management-console local session cookie name. |
| `MNG_SESSION_COOKIE_MAX_AGE_MS` | `7200000` ms (2 hours) | Management-console local cookie lifetime. |
| `MNG_SESSION_SECRET` | no production default | Management-console local session signing secret. |

`AUTH_INTERNAL_SERVICE_TOKEN` is a shared secret between `management-console`
and `auth-backend`. It allows management-console to make server-to-server auth
calls that are exempt from browser CSRF checks. Production deployments must set
the same non-placeholder value in both services. The deployment contract marks
this variable as required and intentionally provides no default. This token is
service authentication for internal calls, not a browser CSRF token; do not
expose it in frontend runtime config or any `VITE_*` variable.

Production images keep frontend bundles environment-neutral. Container entrypoints
emit public `VITE_*` values into each frontend's `runtime-config.js` when the
container starts, so deployment repositories should provide those values as
runtime environment variables instead of rebuilding images per environment.

## EthicApp Image Dependencies

The `ethicapp` image carries the backend's production dependencies in
`/app/backend/node_modules`, installed with `npm ci --omit=dev` when the image
is built (#1457). A container started with any `NODE_ENV` other than
`development`, the web process and the PDF render worker alike, uses them as
they are: its start installs nothing and needs no access to the npm registry.
The entrypoint logs `Using the image's dependencies in /app/backend.` and
checks that they were installed from the image's own `package-lock.json`; if
they are missing or were not, it exits with an error instead of starting.
Images built before #1457 (every release up to `v2026.12.22` at least) carry
no backend `node_modules` and run `npm ci` at every start. Only the development Compose stack installs at start,
into its `node_modules` volumes, because it mounts the source over `/app`.

## NGINX Maintenance Mode

The `nginx` image can start in maintenance mode by setting
`NGINX_MAINTENANCE_MODE=true`. In that mode, NGINX does not proxy to
application services. It serves a static English maintenance page with
`503 Service Unavailable` for public application routes, including `/`,
`/student/`, `/mng/`, and `/auth/login`.

Set `NGINX_MAINTENANCE_RETRY_AFTER` to control the `Retry-After` header. The
default is `3600`, which means clients should retry after one hour.

The `/healthz` and `/readyz` endpoints return `200` with the text
`maintenance`, so operators can verify that NGINX is up while application
services are intentionally stopped. Disable maintenance mode by starting NGINX
again with `NGINX_MAINTENANCE_MODE=false` or by unsetting the variable.

When `NGINX_MOVED_TO_URL` is set as well, `/` answers `200` with the notice of
an installation that has moved instead of the maintenance page; see "Moved
Installation Notice" in `INSTALL.md`.

In normal production mode, NGINX renders its upstream configuration from
`nginx/conf.d/default.conf.template` at container startup. The upstream service
names remain stable Docker DNS names, while the ports come from the same
deployment contract variables used by the application services:

| Upstream | Service DNS name | Port variable |
| --- | --- | --- |
| Legacy EthicApp | `ethicapp` | `ETHICAPP_NODE_PORT` |
| Auth backend | `auth-backend` | `PORT` |
| Student app | `ethicapp-student` | `ETHICAPP_STUDENT_NODE_PORT` |
| Management console | `management-console` | `MNG_PORT` |

Provide these variables to the NGINX container as well as the owning
application containers. This keeps production proxy routing aligned with the
deployment contract and avoids hard-coded internal ports. NGINX also reads
`ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES`, with the value `ethicapp` gets, for the
body size of the takeout import upload route (see "Takeout Import" below). The rendered
production config also preserves the `auth_request` session-renewal behavior:
protected routes read `Set-Cookie` from the auth check response and propagate it
back to the browser so sliding sessions continue to work in production.

## NGINX Error Responses and Request Correlation

NGINX classifies each request as a page navigation or an API call. It uses
`Sec-Fetch-Mode: navigate`, then `Sec-Fetch-Dest: document`, then an `Accept`
header containing `text/html`; every other request counts as an API call. The
classification only changes how NGINX answers errors it produces itself:

| Situation | Page navigation | API call |
| --- | --- | --- |
| Missing or expired session on a protected route | `302` to `/auth/login` | `401` with `{"status":"expired"}` |
| Upstream down or timed out, or auth check failed (`500`, `502`, `503`, `504`) | Readable "temporarily unavailable" page, same status | `{"status":"unavailable"}`, same status |

Errors returned by the applications themselves pass through unchanged. When
`auth-backend` expires a session, NGINX also forwards the `Set-Cookie` that
clears the auth cookie, on both the redirect and the JSON `401`.

Every response carries an `X-Request-Id` header. NGINX keeps a well-formed
`X-Request-Id` set by a proxy in front of it (8 to 128 characters from
`A-Z a-z 0-9 . _ -`) and generates one otherwise. It forwards the id to every
upstream, and the unavailable page shows it as a reference users can report.

Access log lines use the `ethicapp_edge` format, which includes `request_id`,
the request classification, the auth check status, the user id, the upstream
status, and upstream and total response times. `ethicapp` logs the same
`request_id`, so an edge line can be joined with the application line for the
same request. No environment variables are involved.

## Student Anonymization

Periodic student data anonymization is documented in
[`student-anonymization-overview.md`](./student-anonymization-overview.md).
That document explains the implemented components, data coverage, audit model,
runtime variables, and verification approach. Operators should use
[`student-anonymization-maintenance-runbook.md`](./student-anonymization-maintenance-runbook.md)
for the step-by-step maintenance window procedure and
[`student-anonymization-data-map.md`](./student-anonymization-data-map.md) for
field-level coverage decisions.

Database schema changes are delivered through the `db-migrations` image. This
image is based on Flyway and includes `database/migrations` from the release.
Run it as a short-lived migration job before starting or updating application
services. Production deployments should not rely on bind-mounted migration files
or a git checkout on the target host. The image accepts the same `PG*`
connection variables used by the application services and maps them to Flyway
configuration at startup. It also falls back to `POSTGRES_DB`, `POSTGRES_USER`,
and `POSTGRES_PASSWORD` when the migration job uses the database env file.

Semantic tag taxonomies are delivered with the `ethicapp` image under
`/database/seeds/tag-taxonomies`. The web entrypoint runs the taxonomy seed
before starting the application in every runtime mode. The seed is idempotent:
new or edited JSON taxonomy files from the deployed release are upserted into
`tag_taxonomies`, `tag_categories`, `tags`, translations, and aliases. Leave
`ETHICAPP_SEED_TAG_TAXONOMIES=true` in production unless the deployment mounts
and manages a different seed directory through `ETHICAPP_TAG_TAXONOMY_SEED_DIR`.

Redis is role-specific in production. Use `REDIS_APP_*` for the application
Redis: Express session storage, the domain-event pub/sub channel that
`ethicapp-student` uses to notify `ethicapp` (`canonical-schemas/events/README.md`),
and other application state that must not be evicted as cache. Use
`REDIS_CACHE_*` for database-derived cache entries. Production deployments should
expose distinct service names, normally `redis-app` and `redis-cache`, and should
not provide generic `REDIS_HOST`, `REDIS_PORT`, or `REDIS_URL` fallbacks.
Development may map both roles to the same Redis instance. The default
production memory limits are `REDIS_APP_MAXMEMORY=128mb` and
`REDIS_CACHE_MAXMEMORY=256mb`.

### Migrating from `REDIS_SESSION_*`

`REDIS_APP_*` replaces `REDIS_SESSION_*` (#660). The old names are not part of
the contract and the services no longer read them, so a deployment adopting this
release must rename them in the same change:

1. Rename `REDIS_SESSION_HOST`, `REDIS_SESSION_PORT`, `REDIS_SESSION_URL`,
   `REDIS_SESSION_MAXMEMORY` and `REDIS_SESSION_MAXMEMORY_POLICY` to their
   `REDIS_APP_*` equivalents in the environment values.
2. Rename the Redis service to `redis-app`, or add `redis-app` as a network alias
   of the existing `redis-session` service. Keeping the same data volume means no
   data migration: existing sessions survive the rename.

The PDF render worker is a separate process that uses the same `ethicapp` image.
Deploy it as its own service with `ETHICAPP_PROCESS_ROLE=pdf-render-worker`,
provide the `PDF_RENDER_*` variables from the contract, and mount the same
protected uploads volume used by `ethicapp`. Do not expose rendered PDF pages or
manifests through NGINX/static mounts; they must stay behind authorization-aware
application endpoints.

## Phase Numbers

Migration `V33__stages_unique_session_number.sql` (#906) adds
`UNIQUE (sesid, number)` to `stages`: an activity has at most one phase with
each number. Before this release, a phase was built by several requests from
the teacher's browser, and a failure between them, a retry or a second tab
could leave two phases with the same number in one activity.

The migration first removes the duplicates it can remove safely. Of each set of
phases that share an activity and a number, it keeps the activity's current
phase, and deletes the others, oldest first, with their questions or roles and
their groups, as long as nothing else refers to them: no student response,
chat message, external service job or result, or pending finalization. It
prints a notice for each phase it deletes or keeps.

When two phases of a set both hold data, the migration stops with
`Some sessions still have two phases with the same number, both holding data.`
and changes nothing (Flyway rolls it back). The application must not be
started on the new release until the migration has run. To list the
duplicates and what each phase holds, run this read-only query against the
database (it reads tables V57 drops, so it is valid only before the generic
model cutover):

```sql
SELECT st.sesid,
       st.number,
       st.id AS phase_id,
       st.id = s.current_stage AS is_current,
       (SELECT count(*) FROM differential_selection AS ds
        INNER JOIN differential AS d ON ds.did = d.id
        WHERE d.stageid = st.id) AS differential_answers,
       (SELECT count(*) FROM actor_selection AS a WHERE a.stageid = st.id) AS ranking_answers,
       (SELECT count(*) FROM chat AS c WHERE c.stageid = st.id) AS chat_messages,
       (SELECT count(*) FROM differential_chat AS dc
        INNER JOIN differential AS d ON dc.did = d.id
        WHERE d.stageid = st.id) AS differential_chat_messages,
       (SELECT count(*) FROM external_service_jobs AS j WHERE j.phase_id = st.id) AS service_jobs
FROM stages AS st
INNER JOIN sessions AS s ON st.sesid = s.id
WHERE (st.sesid, st.number) IN (
    SELECT sesid, number
    FROM stages
    WHERE sesid IS NOT NULL
    GROUP BY sesid, number
    HAVING count(*) > 1
)
ORDER BY st.sesid, st.number, st.id;
```

Resolving such a set means deciding which phase's answers to keep, so it is a
decision about the course's data, not an automatic step. Take a backup first
([`production-backup-runbook.md`](./production-backup-runbook.md)), keep the
activity's current phase or else the one with the answers, and delete the
other phase's answers, chat messages, groups, questions or roles and the phase
itself, then run the migration job again. If the activity is finished and its
answers no longer matter, the teacher may prefer to delete it instead. A phase
numbered above its activity's current phase that is not a duplicate is left
alone: it was never started, and the next start of that phase removes it.

## Participant Pseudonyms

Migration `V34__activity_participant_pseudonyms.sql` (#897) creates the empty
table `activity_participant_pseudonyms`, with the numbers the teacher's
dashboard shows in place of students' names while the teacher hides them. It
changes no existing row and needs no environment variable or operator action;
apply it with the rest of the release's migrations, after V33.

ethicapp fills the table as teachers open their dashboards: one row per student
and activity. Its foreign keys cascade, so deleting a session or an account
deletes its rows, and forgetting a student or a teacher keeps them, as
[`student-anonymization-data-map.md`](./student-anonymization-data-map.md)
explains. Should the table be emptied, the dashboard draws new numbers, which
differ from the ones shown before.

## Design Case Associations

From this release on, `POST /designs` and `PATCH /designs/:id` accept a case
only when the teacher may pick it in the design editor's case search: it
exists, it is not archived, and it is the teacher's own or public (#924).
Earlier releases stored any `caseId`, and a design's creator may read its case,
the case PDF and the rendered pages. A design that points at another teacher's
private case therefore gives its creator read access to that case.

Such a row has one of two origins. A teacher may have picked the case while it
was public, before its author made it private: `PATCH /cases/:id/visibility`
turns the public designs that use the case private and leaves every design's
`case_id` as it is. Or someone crafted a request to an earlier release. The new
check keeps a design's unchanged `case_id` on update, so the rows below remain
until someone acts on them.

Before deploying, run this read-only query against the production database and
keep its output. It reads `designs.locked`, which V57 drops, so it is valid
only before the generic model cutover:

```sql
SELECT d.id AS design_id,
       d.creator AS design_creator,
       d.visibility AS design_visibility,
       d.locked AS design_locked,
       c.id AS case_id,
       c.creator AS case_creator,
       c.archived AS case_archived,
       EXISTS (SELECT 1 FROM activity AS a WHERE a.design = d.id) AS used_by_activity
FROM designs AS d
INNER JOIN ethical_cases AS c ON c.id = d.case_id
WHERE c.visibility IS DISTINCT FROM 'public'
  AND c.creator IS DISTINCT FROM d.creator
ORDER BY c.id, d.id;
```

The query changes no data. Each row is a design whose creator reads another
teacher's private case through it. The database records neither when a design
was created nor when the case became private, so the data alone cannot tell the
two origins apart: review each row with the case's author before changing it.
Detaching a case (`UPDATE designs SET case_id = NULL WHERE id = ...`) removes
the access, and it also removes the case from that design and from the
activities launched from it (`used_by_activity`), which then show no case. Take a backup first
([`production-backup-runbook.md`](./production-backup-runbook.md)).

### Private cases with public designs

Anyone may read a case that a public design points at, together with its PDF
and rendered pages. So when a case becomes private, the public designs that use
it become private as well. `PATCH /cases/:id/visibility` (the share switch on
the case card) has done so; from this release on, `PATCH /cases/:id` (the case
form) does too (#934). Earlier releases left the designs public when the
teacher made the case private through the form, and the case stayed readable by
every teacher and student.

Before deploying, run this read-only query against the production database and
keep its output:

```sql
SELECT c.id AS case_id,
       c.creator AS case_creator,
       c.visibility AS case_visibility,
       d.id AS design_id,
       d.creator AS design_creator,
       d.archived AS design_archived,
       EXISTS (SELECT 1 FROM activity AS a WHERE a.design = d.id) AS used_by_activity
FROM ethical_cases AS c
INNER JOIN designs AS d ON d.case_id = c.id
WHERE c.visibility IS DISTINCT FROM 'public'
  AND d.visibility = 'public'
ORDER BY c.id, d.id;
```

The query changes no data. Each row is a public design that keeps a private
case readable. Once this release is deployed, the case's author repairs a case
by saving it through the case form with the visibility left private, or by
switching it to public and back to private on its card: both turn its public
designs private. Neither works while a launched activity uses the case
(`used_by_activity`, or another design of the case used by an activity), since
both refuse to change such a case. For those cases, decide with the case's
author, take a backup first, and run the statement the endpoints run, for one
case at a time:
`UPDATE designs SET visibility = 'private', public = false WHERE case_id = ... AND visibility = 'public'`.

## Archived Activities

From this release on, only a finished activity can be archived:
`PATCH /activities/:session_id/archive` answers `409 ACTIVITY_NOT_FINISHED`
for any other, and restoring is always allowed (#1048). It replaces
`PATCH /activities/:session_id/toggle_archived`, which flipped the flag of any
activity, so earlier releases may have archived activities that were not
started or still in progress.

Before deploying, run this read-only query against the production database and
keep its output. Status `3` is `finished` (`ethicapp/common/modules/session-status.js`):

```sql
SELECT s.id AS session_id,
       s.creator,
       s.name,
       s.status,
       s.time AS launched_at,
       s.current_stage,
       EXISTS (
           SELECT 1
           FROM activity_finalizations AS f
           WHERE f.session_id = s.id
       ) AS finalization_pending
FROM sessions AS s
WHERE s.archived = true
  AND s.status IS DISTINCT FROM 3
ORDER BY s.creator, s.id;
```

The query changes no data. Each row is an archived activity that is not
finished, a state the new rule no longer allows and the new activities page
does not expect. Settle each one with its teacher before the release:

- If the activity is over, the teacher opens it from "Archivadas" and finishes
  it from its dashboard. Finishing runs the whole finalization (students told,
  AI services closing their rooms), so do not set `status` by hand.
- Otherwise restore it, which puts it back in "En curso" and changes nothing
  else: `UPDATE sessions SET archived = false WHERE id = ...`.

Rows left after the release can still be restored by their teacher, since the
new route always allows `archived: false`.

## Case-Insensitive Emails

Migration `V42__retire_rut_and_unique_mail_ci.sql` (#1068) makes `users.rut`
nullable and replaces the case-sensitive `users_mail_unique` constraint with
the unique index `users_mail_lower_unique` on `lower(mail)`: two accounts can
no longer have emails that differ only in letter case, such as
`Ana@example.com` and `ana@example.com`. Sign-up and login already compared
emails that way, but accounts created by older code, by the bootstrap scripts
or by hand may still collide.

When such accounts exist, the migration stops with
`Some accounts have emails that differ only in letter case: ...`, listing each
lowercased email and the ids of its accounts, and changes nothing (Flyway
rolls it back). The application must not be started on the new release until
the migration has run. Before deploying, run this read-only query against the
production database and keep its output:

```sql
SELECT lower(u.mail) AS mail_key,
       u.id AS user_id,
       u.mail,
       u.role,
       u.active,
       u.email_confirmed,
       u.anonymized_at,
       u.last_login_at,
       u.created_at,
       (SELECT count(*) FROM sessions AS s WHERE s.creator = u.id) AS activities_created,
       (SELECT count(*) FROM sesusers AS su WHERE su.uid = u.id) AS activities_joined
FROM users AS u
WHERE lower(u.mail) IN (
    SELECT lower(mail)
    FROM users
    GROUP BY lower(mail)
    HAVING count(*) > 1
)
ORDER BY mail_key, u.id;
```

No rows means the migration will pass. Each set of rows with the same
`mail_key` is one person, or two people, holding accounts the new index
refuses. Resolving a set is a decision about people's data, so the migration
does not make it. Take a backup first
([`production-backup-runbook.md`](./production-backup-runbook.md)), then, for
each set:

- Keep the account the person uses: the one that signs in (`last_login_at`),
  owns activities or joined them. When only one account is active, keep that
  one.
- Give every other account of the set a different email, so it no longer
  collides, and leave its data where it is. Prefer the person's other real
  address when they have one; otherwise use a placeholder the person can tell
  apart, for example
  `UPDATE users SET mail = 'duplicate-' || id || '-' || mail WHERE id = ...`.
  The account keeps its activities, cases and designs, and an administrator
  can still deactivate it, or delete it from the management console if it was
  never active.
- Do not merge accounts by moving rows between user ids: no tool does it, and
  responses, groups and pseudonyms refer to the user id.

Run the query again until it returns no rows, then run the migration job.

### Dropping the RUT (V43)

Migration `V43__drop_users_rut.sql` (#1072) drops the `users.rut` column and
its index `idx_users_rut`. The RUT values still stored, from accounts created
before the RUT was retired, are deleted with the column and are not migrated
anywhere (epic #1067); after the migration they exist only in backups taken
before it.

Deploy V42 and V43 in the same release, together with the code of the whole
epic (#1069, #1070, #1071 and #1072). Images built before that code read or
write `users.rut`: sign-up, login, the console's search and forgetting, and
the report exports fail once V43 has run. For the same reason, rolling back to
an earlier image after V43 needs the database restored from the backup taken
before the migration. Flyway applies V42 before V43, so when V42 stops on
colliding emails, V43 does not run either.

## Design Documents v2 Cutover

The `ethicapp` image ships `/app/backend/scripts/upgrade-designs-to-v2.js`
(#1327 and #1350, epic #1321). It converts every stored design document
(`designs.design`) to `ethicapp-design/v2` with `upgradeDesignV1ToV2`
(#1324), stores what goes with the converted document (see "What `--apply`
writes" below), and reports what it converts and what it cannot. It is a
runbook step, run by hand in a one-off `ethicapp` container; the entrypoint
never runs it. It needs no environment variable beyond the database
connection the container already has.

The script has two modes:

- `--dry-run`, the default, reads every design in id order, in batches,
  converts it in memory and writes a report. It writes nothing: its database
  sessions are read-only (`default_transaction_read_only`), so it can run
  against a live database or against a copy of one, at any time. To compute
  the input hash of a claim typology it also reads the AI service policy and
  the AI Additions connection through the application's own database
  connection, as saving a design does; those reads are not in a read-only
  session, but they only read.
- `--apply --cutover` converts in batches of `--batch-size` designs (100 by
  default), each batch in one transaction. It skips designs already v2, so a
  second run changes nothing, and it leaves unchanged every design it cannot
  convert, which the report lists. A design saved between the read and the
  write keeps what its author saved and is reported as
  `changed-concurrently`; run the script again to convert it. If a batch
  fails, the batches before it stay converted and the run stops; running it
  again continues where it stopped.

`--apply` without `--cutover` is refused before connecting to the database.
Until the cutover release, the running application reads v1 design documents,
so converting them earlier would break every design in use. Run
`--apply --cutover` only during the cutover release's deployment, after the
migration job and with that release's images, as "Running it at the cutover"
below describes. Take a backup first
([`production-backup-runbook.md`](./production-backup-runbook.md)): the
conversion has no reverse.

### What `--apply` writes

For each v1 design it converts, one statement writes, only while the stored
document is still the one it read:

- the v2 document;
- its completeness, `designs.complete` and `designs.completeness_errors`
  (V54), with the errors a save of that document would store;
- when the design's creator is anonymized (a forgotten teacher,
  `users.anonymized_at`) and the design has no `author_name`,
  `designs.author_name` (V55, decision F): the v1 `metainfo.author`, trimmed,
  which v2 drops. A blank author, or one that holds an email address, writes
  nothing, and `metainfo.email` is never read. A design whose creator is not
  anonymized gets no `author_name`, also when a forgotten teacher transferred
  it to that creator: forgetting the creator later fills it.

Then, in the same transaction, it rewrites the design's claim typology
(`design_analyses`, service `case-analyst-claim-typology`, decision G) when
the typology names questions by position (`p<n>-q<m>`, the unit ids before
#1330), only while the stored typology is still the one it read:

- Each typology's `questionId` becomes the key the conversion gave the
  question at that v1 position, and its `phaseId` the key of that phase. A
  typology that answers another text than the converted question's, that
  records no text hash, or whose position holds no question keeps its
  positional id and is listed in the report; it would not match anyway.
- `input_hash` becomes the hash the claim typology adapter computes for the
  converted design, so the next save of the design requests no new
  generation. That happens only when the stored hash is the one the adapter
  computed before #1330 for the same case, questions and evidence inventory,
  and no generation is in flight. Otherwise the stored hash stays, and the
  next save requests a generation, as it would have before the cutover. The
  hash depends on the current AI service policy and AI Additions connection,
  which the script reads as a save does. Nothing is sent to AI Additions.

For a design already v2 that has no stored completeness, it stores the
completeness alone. A design already v2 keeps its claim typology as it is,
since the v1 positions the typology names are gone.

### The report

The report is JSON. It goes to standard output, or to the file named by
`--report <path>` inside the container; progress, a one-line summary and the
log lines of the external services registry go to standard error. Run
`docker compose` with `-T`, so that standard output carries only the report.

Its `counts` give the designs in total, v1, already v2, with another kind of
document, convertible, converted, already v2 without completeness and with
it stored, changed concurrently, with shape errors and incomplete; the
author names to keep; the claim typologies that name questions by position,
those to rewrite and rewritten, and their positional units, units to rewrite
and units kept; and the number of occurrences and of designs of each warning,
shape error and completeness code, and the number of each author name
outcome, kept unit reason and input hash outcome.

Each entry of `designs` gives a design's id, UUID, creator user id and outcome
(`convertible` or `converted`, `already-v2`, `completeness-pending` or
`completeness-stored`, `shape-errors`, `changed-concurrently`), its warnings,
shape errors and completeness errors, each as a code and a JSON Pointer path,
`authorName` (`from-metainfo`, `blank`, `email`, or null when no name is to
be kept), and `claimTypology`, null unless the design's typology names
questions by position. A `claimTypology` gives the typology's status, its
positional units, the units to rewrite, the units kept with their reason
(`text-changed`, `no-text-hash`, `no-question`), what happens to the input
hash (`rewritten`, `out-of-date`, `in-flight`, `not-applicable`,
`unverified`) and an outcome (`rewritable` or `rewritten`, `unchanged`,
`changed-concurrently`). Warning paths point into the v1 document, error
paths into the v2 one. The report holds no titles, design text, names or
emails, but its user ids and design ids identify teachers' work: keep it with
the deployment's records, not in public places.

Each converted document, and each design already v2, is validated as saving
a design validates it (`validateDesign`, #1325), which the report names in
its `completenessSource` (`design-validation`):

- Shape errors, the key rules among them (keys unique within the design,
  `prevPhasesResponse` naming earlier phases, the AI services' context items
  naming items of the same phase), make a design `shape-errors`, and
  `--apply` leaves it unchanged.
- Otherwise its completeness errors are the ones the design is stored with.
  A design is incomplete when it has no phase, a phase without items or
  without instructions, a team phase without a grouping algorithm, a team
  phase that keeps the groups of an earlier team phase that does not exist,
  an item type that is not available (converted ranking designs, decision
  D), or an item that breaks its type's rules.

So the dry run's `incomplete` count, its count for each completeness code,
its author names and its claim typologies are what `--apply` will store.

### Dry runs before the cutover

The script reads the columns of V54 and V55, so its database must be at V55
or later. In the local Compose stack, which applies every migration when it
starts, a dry run can run against the running stack at any time, with `exec`:

```bash
docker compose exec -T ethicapp \
  node /app/backend/scripts/upgrade-designs-to-v2.js --dry-run > design-upgrade-dry-run.json
```

A deployed installation runs a release without the script, on a database at
V53, until the cutover. Its dry runs therefore go over a copy of its
database, restored into a disposable PostgreSQL container and migrated with
the cutover release's `db-migrations` image, as step 2 of "Generic Model
Cutover" below describes.

### Running it at the cutover

The conversion runs before the cutover release's web service takes traffic.
That release reads only v2 documents: until the script has converted them,
every v1 design lists with an empty title and launch refuses it. It also runs
before the canonical activity seed, which replaces a v1 seed design it finds
by title with the manifest's v2 document; a design already v2 keeps its
positional claim typology.

Step 6 of "Generic Model Cutover" below gives the whole sequence of the
cutover release on a deployed installation, with V57, V58 and the checks
after each step; this section explains the conversion's part of it.

So the script runs in a one-off container of the new `ethicapp` image, after
the migration job and before the services start:

- `--entrypoint sh` replaces `/app/entrypoint.sh`, which ignores the
  command it is given and starts the web process. Without the entrypoint, the
  container runs neither the web process nor the seeds.
- The command changes to `/app/backend` and runs the script with the
  backend's production dependencies, which the image carries since #1457
  ("EthicApp Image Dependencies" above). Images built before #1457 carry
  none: their entrypoint installs them at every start, so a one-off
  container that skips it must install them itself. With such an image, put
  `npm ci --omit=dev --no-audit --no-fund >&2 &&` before `exec node` in the
  commands below; npm's output then goes to standard error, to keep the
  report alone on standard output, and the run needs access to the npm
  registry. Without it the script fails with `Cannot find package 'pg'`
  (found in the rehearsal of #1381 on a copy of staging).
- `-e ETHICAPP_SEED_CANONICAL_ACTIVITIES=false` sets the canonical seed's
  existing switch to off for that run. The entrypoint, which reads it (and
  runs the seed in production mode only when it is exactly `true`), does not
  run, so the switch is a safeguard that states the intent; no new variable
  is needed.
- `docker compose run` starts the services `ethicapp` depends on. In the
  local stack these include `flyway`, so the migrations are applied first.
  Locally, `/app/backend/node_modules` is the
  `ethicapp_backend_node_modules` volume, which the development entrypoint
  fills the first time the stack starts.

On a deployed installation, from the deployment workspace:

1. Take a backup.
2. Stop the old release's `ethicapp` and `ethicapp-pdf-worker` services, or
   put NGINX in maintenance mode ("NGINX Maintenance Mode" above), so that no
   teacher saves a design while the script runs.
3. Pull the cutover release's images and run the migration job.
4. Run the dry run with the new image, and read its report:

   ```bash
   cd "$DEPLOY_PATH"
   set -a && . apps/ethicapp/generated/compose.env && set +a
   docker compose --project-name "$COMPOSE_PROJECT_NAME" \
     --env-file apps/ethicapp/generated/compose.env \
     run --rm -T --entrypoint sh -e ETHICAPP_SEED_CANONICAL_ACTIVITIES=false \
     ethicapp -c 'cd /app/backend && exec node scripts/upgrade-designs-to-v2.js --dry-run' \
     > "design-upgrade-dry-run-$(date +%Y-%m-%d).json"
   ```

5. Run the same command with `--apply --cutover` in place of `--dry-run`, and
   keep its report:

   ```bash
   docker compose --project-name "$COMPOSE_PROJECT_NAME" \
     --env-file apps/ethicapp/generated/compose.env \
     run --rm -T --entrypoint sh -e ETHICAPP_SEED_CANONICAL_ACTIVITIES=false \
     ethicapp -c 'cd /app/backend && exec node scripts/upgrade-designs-to-v2.js --apply --cutover' \
     > "design-upgrade-apply-$(date +%Y-%m-%d).json"
   ```

   If its `changedConcurrently` count is not zero, run it again.
6. Start the services (`docker compose ... up -d`), and take NGINX out of
   maintenance mode if it was in it.

## Generic Model Cutover

The cutover release ships epic #1321 (design documents v2) and epic #1364
(the generic item, response and chat model of roadmap #1294) together. On a
target running `v2026.12.20.1` (Flyway V53) it applies five migrations:

- V54 stores each design's completeness, and V55 the author name of a
  forgotten teacher's design ("Design Documents v2 Cutover" above);
- V56 adds the generic tables (`item_instances`, `responses`, `chat_rooms`,
  `chat_messages`), the activity's design snapshot and the new references of
  AI service jobs, results and mediation decisions; it changes no existing
  row;
- V57 (`database/migrations/V57__drop_legacy_activity_tables_and_wipe_activities.sql`,
  #1380) deletes every activity, finished or not (decision B of epic #1364):
  - it drops the legacy tables `differential_selection`, `differential_chat`,
    `differential`, `actor_selection`, `actors`, `chat`, `jigsaw_users` and
    `jigsaw_role`, with V31's indexes on them;
  - it wipes with plain `DELETE`s: every mediation decision (their message
    links cascade); the AI service results tied to an activity, or whose job
    is, or without a job and whose `raw_payload` has a `sessionId` or
    `session_id` key; the jobs tied to an activity; then chat rooms, item
    instances, `activity` rows,
    report export audit rows, finalizations, pseudonyms, teams and their
    members, session participants, phases (`stages`) and sessions;
  - it drops the replaced columns: `question_id`, `source_kind` and
    `source_id` of external service jobs, `question_id` of results, the V46
    and V47 message id columns of mediation decisions,
    `activity_report_exports.design_type` and `designs.locked`;
  - it makes `activity.design_snapshot`, `design_schema_version` and
    `session` NOT NULL, with a unique index on `activity(session)`.
- V58 (`database/migrations/V58__wipe_jobless_callback_results_of_activities.sql`,
  review of wave 6 of epic #1364) deletes the AI service callback results
  without a job that answered an activity and that V57 keeps because their
  payload has no session key. A callback that matches no job carries no
  activity reference, since the registry stores every callback before it
  authorizes it; such a row holds the whole payload, refused (`failed`) or
  accepted on a verified destination. V58 deletes a job-less result whose
  `raw_payload` is a JSON object and:
  - whose `room` has one of EthicApp's Polyadic room name forms,
    `ethicapp-s<session>-p<phase>-g<group>` or `ethicapp-r<chatRoomId>`
    (Polyadic's callbacks are `{"room", "evaluations", "decisions"}`, with
    agent messages and mediation decision records whose reasons summarize
    what participants said). A chat room name whose chat room still exists
    is kept, which only happens on a development database where V57 ran in
    an earlier release;
  - that has a `client_context` object (the tutor's echoed context);
  - or that has at its top level a key naming a session, phase, group, item
    instance, response, chat room, chat message or legacy question, in camel
    or snake case (the tutor's top-level copies, the mock review's ids).

  Case Analyst's callbacks (a camelCase `clientContext` with a case or design
  id, and documents whose claim typologies carry the design's `phaseId` and
  `questionId`) stay: V58 reads ids at the top level and in `client_context`
  only.

  Users, cases, designs, design analyses, case analyses and takeout requests
  stay, and so do the AI service jobs of case and design analyses and of
  forgotten users (`user-forgotten`), with their results. On the local
  development dump of the #1380 and #1381 rehearsals V57 took 123 sessions,
  118 activities, 765 jobs and 270 results to 0 sessions, 0 activities, 145
  jobs and 39 results, with users, cases, designs and analyses unchanged.
  Its 59 job-less results were 56 tutor callbacks with top-level ids, which
  V57 deletes, and 3 Case Analyst callbacks, which stay; it had no Polyadic
  callback without a job, so V58 deleted nothing there. The rehearsal of
  step 2 counts the job-less results of each target by shape.

  The `DELETE`s keep the sequences (no `RESTART IDENTITY`), so a new session,
  activity, phase, group or room never reuses the id of a wiped one. Ids that
  outlive the wipe stay unambiguous: participants' drafts in their browsers'
  local storage, the descriptor cache in Redis, Polyadic's room names and the
  research archives.

No file needs deleting with the activities, and V57 queues nothing in
`upload_deletion_requests`. Reports are streamed to the teacher as CSV and
never stored; `activity_report_exports` holds audit rows only; the uploads
hold only `cases/`, `user-profiles/` and `takeouts/`, none of them tied to a
session.

After the migrations, the design conversion of "Design Documents v2
Cutover" turns every stored design into `ethicapp-design/v2` before the web
service takes traffic. On the targets that use AI, the AI Additions release
of ethicapp-ai-additions#343 is deployed before the cutover day, and its
cleanup commands run in step 6.7, after V57 and V58 have succeeded.

V57 and V58 cannot be undone. Teachers keep their activities through the
reports and the takeout, and the full database dump of step 4 keeps
everything for research and as the only way back (step 8).

The runbook runs on staging first, then on production. Production uandes
and production UVa may share a day; UVa has no AI Additions, so steps 5
and 6.7 and the AI checks of step 7 do not apply to it. A target that holds
only test data, such as staging after the reset of ethicapp-deployment#62,
needs no announcement, report or takeout deadline and no research dump; it
still needs the dump of step 4 as its rollback point.

| Step | When | Downtime |
| --- | --- | --- |
| 1. Announcement | Cutover day minus 14 days, reminders at minus 7 and minus 1 | None |
| 2. Rehearsal on a copy | Before the announcement, and again in the last week | None |
| 3. Reports and takeout packages | Until the deadlines of step 1 | None |
| 4. Freeze and dump | Cutover day | The target is closed from here |
| 5. AI Additions counts and dump | Cutover day, after step 4 | Closed |
| 6. Deployment, with the AI Additions cleanup in 6.7 | Cutover day | Closed until 6.8 |
| 7. Verification | Cutover day, right after 6.8 | None |
| 8. Rollback limits | Read before step 4 | |
| 9. Deployment record | During and after the cutover | |

### Releases that ship together

| Project | Release | Images |
| --- | --- | --- |
| ethicapp-main | `<release-tag>`, the cutover release | `ethicapp` (and `ethicapp-pdf-worker`, which uses it), `ethicapp-student`, `ethicapp-management-console`, `ethicapp-db-migrations`. From `main` to the integration branch with #1380 the changed paths are `ethicapp/`, `canonical-schemas/`, `ethicapp-student/`, `management-console/`, `database/`, `deploy/` and documentation, so `ethicapp-auth-backend`, `ethicapp-nginx` and `ethicapp-external-mock-service` do not change. The release pull request recomputes this list from its own diff. |
| ethicapp-ai-additions | `<ai-additions-release-tag>`, the AI Additions release that contains ethicapp-ai-additions#344 (#343); its tag is set when that release is cut | `ats-flask-app`, `ats-celery-worker`, `poly-backend`, `case-analyst`. No migration. Only on targets with AI Additions, and deployed before the cutover day (step 5). |

No environment variable is added, renamed or removed: the contract copy of
the deployment repository stays byte-identical to `deploy/env.contract.yml`
at `<release-tag>`, and the AI Additions release adds none either. If #1380
adds one, the pin pull request in
`ethicapp-deployment` adds it, as AGENTS.md section 7 requires.

### Command conventions

Run steps 4 to 7 from one bash shell on the target's host, with Docker and
read access to the target's uploads directory. Never paste personal data
(names, emails of real people, row contents) or secrets into issues, pull
requests or deployment records; counts, checksums, file names, ids of test
accounts and run ids are fine.

```bash
TARGET=<deployment-target>       # for example ethicapp-staging-uandes
PROJECT=<compose-project>        # COMPOSE_PROJECT_NAME in the target's deployment manifest
DIR=<deploy-dir>                 # holds apps/ethicapp/generated/compose.env for this target
DB=<postgresql-container>        # normally "$PROJECT-postgresql-1"; check with docker ps
UPLOADS=<uploads-host-path>      # the target's uploads host path, from its manifest
KIT=<backup-kit-dir>             # production backup kit built from <release-tag>
ARCHIVE=<archive-dir>            # created empty for the cutover, see step 4
TAG=<release-tag>

# Docker Compose for this target. Refuses to run when the rendered
# compose.env belongs to another target (in local deployment mode, targets
# that share a runner workspace overwrite each other's rendered files).
dc() {
  (
    cd "$DIR" || exit 1
    set -a
    . apps/ethicapp/generated/compose.env || exit 1
    set +a
    if [ "$COMPOSE_PROJECT_NAME" != "$PROJECT" ]; then
      echo "compose.env in $DIR is for '$COMPOSE_PROJECT_NAME', expected '$PROJECT'" >&2
      exit 1
    fi
    docker compose --project-name "$COMPOSE_PROJECT_NAME" \
      --env-file apps/ethicapp/generated/compose.env "$@"
  )
}

# psql in the target's database container.
sql() { docker exec -i "$DB" psql -U postgres -d ethicapp -v ON_ERROR_STOP=1 "$@"; }

# The rows the cutover keeps and the rows it wipes, as counts. A job-less
# AI callback result belongs to an activity when V57 or V58 deletes it.
wipe_counts() {
  sql -At -F ' ' <<'SQL'
WITH jobless AS (
  SELECT coalesce(
           jsonb_path_exists(raw_payload, 'lax $.**.sessionId')
           OR jsonb_path_exists(raw_payload, 'lax $.**.session_id')
           OR (jsonb_typeof(raw_payload) = 'object' AND (
                raw_payload ->> 'room' ~ '^ethicapp-(s[^-\s]+-p[^-\s]+-g[^-\s]+|r[0-9]+)$'
                OR jsonb_typeof(raw_payload -> 'client_context') = 'object'
                OR raw_payload ?| ARRAY['sessionId', 'session_id', 'phaseId', 'phase_id',
                     'groupId', 'group_id', 'itemInstanceId', 'item_instance_id',
                     'responseId', 'response_id', 'chatRoomId', 'chat_room_id',
                     'chatMessageId', 'chat_message_id', 'questionId', 'question_id'])),
           false) AS of_activity
  FROM external_service_results
  WHERE job_id IS NULL
)
SELECT 'kept: users', count(*) FROM users
UNION ALL SELECT 'kept: cases', count(*) FROM ethical_cases
UNION ALL SELECT 'kept: designs', count(*) FROM designs
UNION ALL SELECT 'kept: design analyses', count(*) FROM design_analyses
UNION ALL SELECT 'kept: case analyses', count(*) FROM case_analyses
UNION ALL SELECT 'kept: takeout requests', count(*) FROM takeout_requests
UNION ALL SELECT 'wiped: sessions', count(*) FROM sessions
UNION ALL SELECT 'wiped: activities', count(*) FROM activity
UNION ALL SELECT 'wiped: phases', count(*) FROM stages
UNION ALL SELECT 'wiped: participants', count(*) FROM sesusers
UNION ALL SELECT 'wiped: report export audit rows', count(*) FROM activity_report_exports
UNION ALL SELECT 'wiped: mediation decisions', count(*) FROM external_service_mediation_decisions
UNION ALL SELECT 'kept: job-less AI callback results of no activity', count(*) FROM jobless WHERE NOT of_activity
UNION ALL SELECT 'wiped: job-less AI callback results of an activity', count(*) FROM jobless WHERE of_activity;
SQL
}

# The AI callback results without a job, by service and payload shape: what
# V57 and V58 delete (the room forms, client_context, top-level activity ids,
# a session key deeper) and what stays (Case Analyst's clientContext, other
# rooms, other payloads). Counts only.
jobless_shapes() {
  sql -At -F ' ' <<'SQL'
SELECT service_id,
       CASE
         WHEN jsonb_typeof(raw_payload) IS DISTINCT FROM 'object' THEN 'not an object'
         WHEN raw_payload ->> 'room' ~ '^ethicapp-s[^-\s]+-p[^-\s]+-g[^-\s]+$' THEN 'room-positional'
         WHEN raw_payload ->> 'room' ~ '^ethicapp-r[0-9]+$' THEN 'room-chat-room'
         WHEN raw_payload ? 'room' THEN 'room-other-name'
         WHEN jsonb_typeof(raw_payload -> 'client_context') = 'object' THEN 'client_context'
         WHEN raw_payload ?| ARRAY['sessionId', 'session_id', 'phaseId', 'phase_id', 'groupId',
              'group_id', 'itemInstanceId', 'item_instance_id', 'responseId', 'response_id',
              'chatRoomId', 'chat_room_id', 'chatMessageId', 'chat_message_id', 'questionId',
              'question_id'] THEN 'top-level-activity-ids'
         WHEN jsonb_path_exists(raw_payload, 'lax $.**.sessionId')
              OR jsonb_path_exists(raw_payload, 'lax $.**.session_id') THEN 'session-key-deeper'
         WHEN raw_payload ? 'clientContext' THEN 'clientContext-case-or-design'
         ELSE 'other'
       END AS shape,
       status,
       count(*)
FROM external_service_results
WHERE job_id IS NULL
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3;
SQL
}
```

The image names follow `INSTALL.md`, "Publishable Images", with the owner
`ethicapp-development`.

### 1. Cutover announcement and takeout deadline

The maintainer sends the messages through `<communication-channel>`, in the
installation's language, to every teacher with an account and to the
administrators. Teachers relay to their participants. Fill in the dates:

- `<cutover-date>` and `<window>`: when the target closes and when it is
  expected to open again (America/Santiago for uandes, Europe/Madrid for
  UVa);
- `<takeout-deadline>`: two days before the cutover, so that every package
  is built before the freeze (the web process builds one package at a time);
- `<reports-deadline>`: the end of the day before the cutover.

The first message, 14 days before the cutover, says:

1. On `<cutover-date>` EthicApp closes during `<window>` for an update that
   deletes every activity, finished or not: its participants, groups,
   responses, chat messages and the AI services' feedback on them.
   Accounts, passwords, cases and designs stay.
2. Download the reports you need before `<reports-deadline>`: on the
   Actividades page, open "Reportes" for each activity (archived ones are
   under "Archivadas"), accept the notice, and use "Descargar respuestas" and
   "Descargar chat". The reports include the columns AI services add, which
   are complete only until the cutover.
3. Request your data package before `<takeout-deadline>`: profile page,
   "Descargar mis datos". It holds your cases with their files, your designs
   and your activities with their participants' responses and chat. Once it
   is ready you can download it for 7 days, also after the cutover. A
   package requested after the cutover no longer holds the deleted
   activities.
4. Finish your activities before `<cutover-date>` and do not plan sessions
   across it. Activities left open are deleted too.
5. Designs move to a new format. Ranking designs stay unavailable until the
   ranking item type returns. A phase with more than three semantic
   differential questions must be split before the design can be launched
   (decision J of epic #1364); the teachers concerned receive a list of their
   designs (step 2). Designs already launched become editable.
6. For participants: the activities you joined and your responses and
   messages are deleted. Participants have no download of their own; ask
   your teacher before `<reports-deadline>` if you want a copy of your
   contributions.
7. A full copy of the database, deleted activities included, and a copy of
   the Polyadic agent's conversation data are kept for 24 months, for
   research only. Only Claudio Álvarez may access them, and requests about
   them go to him (decision K of epic #1364).

Seven days before, a reminder repeats items 1 to 4, and the teachers of the
designs found in step 2 receive their list. The day before, a last reminder
goes with the list of activities still open, sent to their teachers:

```bash
sql -At -F ' | ' <<'SQL'
SELECT s.creator, count(*) AS open_activities
FROM sessions AS s
JOIN activity AS a ON a.session = s.id
WHERE s.status IS DISTINCT FROM 3
GROUP BY s.creator
ORDER BY s.creator;
SQL
```

Status 3 is `finished` (`ethicapp/common/modules/session-status.js`). The
query gives user ids; look up their emails on the host when writing to
them, and keep the emails out of the record.

### 2. Rehearsal on a database copy

Before the announcement, and again in the last week, rehearse the migration
and the design conversion on a copy of each target's database with the
cutover release's images. The rehearsal on staging's copy is the acceptance
check of #1381; the dry runs over copies of staging and production are the
ones epic #1321 asks for. Run it on the target's host, so the copy does not
travel: a disposable PostgreSQL container on a network of its own, with no
published port, removed afterwards.

1. Take the copy. The newest set of the target's daily backup will do; else
   take one with the kit (step 4's command with its own prefix and
   directory).

   ```bash
   COPY=<path-to-a-recent-dump-of-the-target>
   REH=ethicapp-cutover-rehearsal
   ```

2. Restore it:

   ```bash
   docker network create "$REH"
   docker run -d --name "$REH-pg" --network "$REH" \
     -e POSTGRES_PASSWORD=rehearsal -e POSTGRES_DB=ethicapp postgres:18
   until docker exec "$REH-pg" pg_isready -h 127.0.0.1 -U postgres -d ethicapp; do sleep 1; done
   docker exec -i "$REH-pg" pg_restore -U postgres -d ethicapp \
     --no-owner --no-privileges --exit-on-error < "$COPY"
   ```

   Check: `pg_restore` exits 0. `pg_isready -h 127.0.0.1` waits for the
   final server; the image's first start runs a temporary one on the socket
   only.

3. Count, migrate, count again:

   ```bash
   reh_sql() { docker exec -i "$REH-pg" psql -U postgres -d ethicapp -v ON_ERROR_STOP=1 "$@"; }
   DB="$REH-pg" wipe_counts > rehearsal-counts-before.txt
   DB="$REH-pg" jobless_shapes > rehearsal-jobless-before.txt
   time docker run --rm --network "$REH" \
     -e PGHOST="$REH-pg" -e PGUSER=postgres -e PGPASSWORD=rehearsal -e PGDATABASE=ethicapp \
     "ghcr.io/ethicapp-development/ethicapp-db-migrations:$TAG" migrate
   DB="$REH-pg" wipe_counts > rehearsal-counts-after.txt
   DB="$REH-pg" jobless_shapes > rehearsal-jobless-after.txt
   ```

   Check: Flyway ends with `now at version v58`; every "kept" count is
   unchanged and every "wiped" count is 0. The time Flyway takes sizes that
   part of the window. `rehearsal-jobless-before.txt` gives the AI callback
   results without a job by service, payload shape and status;
   `rehearsal-jobless-after.txt` has only the shapes that stay
   (`clientContext-case-or-design`, `room-other-name`, `other`, `not an
   object`), with the same counts as before. Any other shape left after the
   migration, or a shape before it that no service in
   `ethicapp/backend/external-services/manifest.json` sends, is a finding
   for the record: read such rows on the copy (never in the record) before
   the cutover.

4. Dry run with the cutover release's `ethicapp` image:

   ```bash
   R="design-upgrade-dry-run-$TARGET-copy-$(date +%Y-%m-%d).json"
   time docker run --rm --network "$REH" --entrypoint sh \
     -e PGHOST="$REH-pg" -e PGUSER=postgres -e PGPASSWORD=rehearsal -e PGDATABASE=ethicapp \
     -e ETHICAPP_SEED_CANONICAL_ACTIVITIES=false \
     "ghcr.io/ethicapp-development/ethicapp:$TAG" \
     -c 'cd /app/backend && exec node scripts/upgrade-designs-to-v2.js --dry-run' > "$R"
   ```

   Its progress and summary go to standard error, and the report to `$R`.

5. Read the report ("The report" above):

   ```bash
   jq '.counts | {total, v1, alreadyV2, otherDocuments, convertible, withShapeErrors,
                  incomplete, authorNamesToKeep, claimTypologies, claimTypologiesToRewrite,
                  claimTypologyUnitsKept}' "$R"
   jq '.counts | {byShapeErrorCode, byCompletenessCode, byAuthorNameOutcome,
                  byInputHashOutcome, byKeptUnitReason}' "$R"
   ```

   What to look for:

   - `withShapeErrors` and `byShapeErrorCode`. `--apply` leaves these
     designs v1, and the cutover release lists a v1 design with an empty
     title and refuses to launch it. Settle each one with its teacher before
     the cutover. `otherDocuments` counts documents that are neither v1 nor
     v2; treat them the same way.
   - `incomplete` by completeness code. `item-type-unavailable` is expected
     for converted ranking designs, which stay hidden until the rankable
     list ships. `too-many-items-of-type` counts converted designs with more
     than three semantic differential items in one phase (`designs`) and
     their phases over the limit (`occurrences`): decision J leaves them
     incomplete until a teacher splits the phase. A converted ranking phase
     holds one rankable list, so in converted designs this code always means
     semantic differential. Other codes (`empty-text`, `phase-without-items`
     and the rest) are drafts that were incomplete before.
   - `authorNamesToKeep` and `byAuthorNameOutcome`. `from-metainfo` names are
     stored for designs of forgotten teachers; `email` and `blank` store
     nothing.
   - Claim typologies, by `byInputHashOutcome`. `rewritten` needs no new
     generation. `out-of-date` and `unverified` keep the stored hash, so the
     next save of the design requests a generation from Case Analyst.
     `in-flight` means a generation was running when the copy was taken;
     the cutover run decides again. `byKeptUnitReason` counts the units that
     keep a positional id (`text-changed`, `no-text-hash`, `no-question`).

   The teachers to write to (item 5 of step 1):

   ```bash
   jq -r '[.designs[]
           | select(.outcome == "shape-errors"
                    or any(.completenessErrors[]?; .code == "too-many-items-of-type"))
           | .creatorId] | unique | .[]' "$R"
   ```

6. Optionally, `--apply --cutover` on the same copy shows what the cutover
   run writes, and a second dry run then reports every design `already-v2`:

   ```bash
   docker run --rm --network "$REH" --entrypoint sh \
     -e PGHOST="$REH-pg" -e PGUSER=postgres -e PGPASSWORD=rehearsal -e PGDATABASE=ethicapp \
     -e ETHICAPP_SEED_CANONICAL_ACTIVITIES=false \
     "ghcr.io/ethicapp-development/ethicapp:$TAG" \
     -c 'cd /app/backend && exec node scripts/upgrade-designs-to-v2.js --apply --cutover' > "${R%.json}-apply.json"
   reh_sql -At -F ' ' -c "SELECT coalesce(design->>'schemaVersion', 'not v2'), complete, count(*)
                          FROM designs GROUP BY 1, 2 ORDER BY 1, 2"
   ```

7. Remove the rehearsal:

   ```bash
   docker rm -f -v "$REH-pg" && docker network rm "$REH"
   ```

Keep the reports and the count files for the deployment record (step 9).
They hold ids and codes, no names, emails or design text.

### 3. Reports and takeout packages

Until the deadlines, teachers download what they need (items 2 and 3 of
step 1). Administrators can follow the takeout queue:

```bash
sql -At -F ' ' -c "SELECT status, count(*) FROM takeout_requests GROUP BY status ORDER BY status"
```

A request still `requested` or `processing` at the freeze must finish
before the services stop (step 4), or its package would be built after V57,
without the activities. Ready packages stay downloadable for their 7 days
after the cutover: V57 keeps `takeout_requests`, and the files under
`takeouts/` stay in the uploads.

A package requested before the cutover is built by the release running then,
with `main`'s v1 exporter: an `ethicapp-takeout/v1` package whose activities
are `ethicapp-activity-export/v1` documents. A package requested after the
cutover is `ethicapp-takeout/v2` and holds `ethicapp-activity-export/v2`
documents of the activities launched since; until there are some, it holds
none.

### 4. Freeze and research dump

1. The gate, 30 minutes before the window, on the running old release. Rows
   marked "must be 0" must be zero before going on; the others go into the
   record:

   ```bash
   install -d -m 0700 "$ARCHIVE"
   sql -At -F ' ' <<'SQL' | tee "$ARCHIVE/freeze-gate.txt"
   SELECT 'must be 0: takeouts in progress', count(*)
     FROM takeout_requests WHERE status IN ('requested', 'processing')
   UNION ALL SELECT 'must be 0: live hook jobs, last 24 h', count(*) FROM external_service_jobs
     WHERE kind = 'hook' AND status IN ('pending', 'dispatched', 'callback-received')
       AND created_at > now() - interval '24 hours'
   UNION ALL SELECT 'must be 0: pending callback results, last 24 h', count(*) FROM external_service_results
     WHERE status = 'pending' AND received_at > now() - interval '24 hours'
   UNION ALL SELECT 'must be 0: analyses in flight, last 15 min',
     (SELECT count(*) FROM case_analyses
        WHERE status IN ('requested', 'processing') AND updated_at > now() - interval '15 minutes')
     + (SELECT count(*) FROM design_analyses
        WHERE status IN ('requested', 'processing') AND updated_at > now() - interval '15 minutes')
   UNION ALL SELECT 'info: activities not finished (wiped anyway)', count(*) FROM sessions AS s
     WHERE s.status IS DISTINCT FROM 3 AND EXISTS (SELECT 1 FROM activity AS a WHERE a.session = s.id)
   UNION ALL SELECT 'info: activity finalizations', count(*) FROM activity_finalizations
   UNION ALL SELECT 'info: live room jobs', count(*) FROM external_service_jobs
     WHERE kind = 'room' AND status IN ('pending', 'open')
   UNION ALL SELECT 'info: takeout packages ready', count(*) FROM takeout_requests WHERE status = 'ready'
   UNION ALL SELECT 'info: upload deletions pending', count(*) FROM upload_deletion_requests WHERE status = 'pending'
   UNION ALL SELECT 'info: erasure requests not done', count(*) FROM user_erasure_requests WHERE status <> 'done';
   SQL
   ```

   Live room jobs are Polyadic rooms still open in AI Additions; V57 deletes
   the jobs, and step 6.7 deletes the rooms.

2. Maintenance mode, with the services still running so that the queues
   drain (takeout packages, PDF renders, upload deletions, erasure
   requests):

   ```bash
   date -u +%Y-%m-%dT%H:%M:%SZ | tee "$ARCHIVE/freeze-start.txt"
   NGINX_MAINTENANCE_MODE=true NGINX_MAINTENANCE_RETRY_AFTER=<seconds> dc up -d --no-deps nginx
   curl -sI "https://<public-host>/" | head -n 5
   ```

   Check: `503` with `Retry-After`. `--no-deps` keeps Compose from
   restarting the application services. `dc` loads the rendered
   `compose.env` after the shell's variables, so that file must not define
   `NGINX_MAINTENANCE_MODE` (the deployment's Compose file reads
   `${NGINX_MAINTENANCE_MODE:-false}`; check with
   `grep -c '^NGINX_MAINTENANCE_MODE=' "$DIR/apps/ethicapp/generated/compose.env"`,
   which answers 0).

3. After a few minutes, run the gate again and append it to
   `$ARCHIVE/freeze-gate.txt`. When the "must be 0" rows are zero and the
   queues are stable, stop the application services; `postgresql` and both
   Redis services stay up:

   ```bash
   dc stop ethicapp ethicapp-pdf-worker ethicapp-student auth-backend management-console
   dc ps
   ```

4. The counts before the cutover:

   ```bash
   wipe_counts | tee "$ARCHIVE/counts-before.txt"
   ```

5. The dump and the uploads archive, with the kit, under a prefix of their
   own so that no retention prunes them:

   ```bash
   ( cd "$KIT" &&
     BACKUP_DB_CONTAINER="$DB" \
     PGHOST=localhost PGPORT=5432 PGUSER=postgres PGDATABASE=ethicapp PGSSLMODE=disable \
     PGPASSWORD="$(docker exec "$DB" printenv POSTGRES_PASSWORD)" \
     BACKUP_UPLOADS=true UPLOADS_PATH="$UPLOADS" \
     BACKUP_DIR="$ARCHIVE" BACKUP_PREFIX=ethicapp-cutover-archive BACKUP_RETENTION_COUNT=100 \
     ./production-backup.sh )
   cd "$ARCHIVE"
   SET=$(ls ethicapp-cutover-archive-*.dump | sed 's/\.dump$//')   # exactly one set
   chmod 0600 "$SET.dump" "$SET-uploads.tar.gz"
   sha256sum "$SET.dump" "$SET-uploads.tar.gz" | tee "$SET.sha256"
   docker exec -i "$DB" pg_restore --list < "$SET.dump" | wc -l
   tar -tzf "$SET-uploads.tar.gz" | wc -l
   ```

   Check: the kit exits 0 and logs both paths with sizes above zero;
   `pg_restore --list` and `tar -tzf` read their files. The dump is at V53
   and holds the activities in the legacy tables; it is the rollback point
   of step 8 and the research archive.

The research archive holds every participant's responses and messages, the
accounts' names and emails, and everything else in the database. It must
not go to the deployment repository, GitHub (issues, pull requests, releases,
artifacts), chat tools, the uploads volume or any path NGINX serves, the
daily backup directory, or any storage without access control. A copy that
leaves the host is encrypted first (for example
`gpg --symmetric --cipher-algo AES256 "$SET.dump"`) and checked with the
`.sha256` file where it lands. The record says where every copy is.

Decision K of epic #1364 (2026-12-22) sets the rules for this archive and for
the `ai-db` archive of step 5: they are kept for 24 months from the dump
date, for research only, and only Claudio Álvarez may access them. Requests
about them go to him. Both are deleted, with every copy, on the dump date
plus 24 months, which the record states. Forgetting an account after the
cutover does not reach the archives; a request about one's data in them goes
to him as well.

#### Local restore of the research dump

A researcher restores the archive on a machine with an encrypted disk, into
a disposable PostgreSQL 18 container that listens on localhost only. Never
restore it into an EthicApp stack: the stack would send email, run the phase
deadline runner and send participants' text to AI services.

```bash
DUMP=/path/to/ethicapp-cutover-archive-YYYYMMDD-HHMMSS.dump
sha256sum -c ethicapp-cutover-archive-YYYYMMDD-HHMMSS.sha256   # macOS: shasum -a 256 -c
docker run -d --name ethicapp-archive \
  -e POSTGRES_PASSWORD=<local-password> -e POSTGRES_DB=ethicapp \
  -p 127.0.0.1:55432:5432 postgres:18
until docker exec ethicapp-archive pg_isready -h 127.0.0.1 -U postgres -d ethicapp; do sleep 1; done
docker exec -i ethicapp-archive pg_restore -U postgres -d ethicapp \
  --no-owner --no-privileges --exit-on-error < "$DUMP"
docker exec ethicapp-archive psql -U postgres -d ethicapp -At -c \
  "SELECT max(version::int) FROM flyway_schema_history WHERE version IS NOT NULL"
```

The last query answers 53. The schema is the one of migrations V1 to V53 at
tag `v2026.12.20.1`, with semantic differential data in `differential`,
`differential_selection` and `differential_chat`, and ranking data in
`actors`, `actor_selection` and `chat`. Connect with any PostgreSQL client at
`127.0.0.1:55432`. When done, remove the container and its data with
`docker rm -f -v ethicapp-archive`.

### 5. AI Additions counts and dump

On targets with AI Additions (staging uandes and production uandes), AI
Additions holds data of the wiped activities that V57 and V58 do not reach:

- Polyadic's rows in `ai-db`, with no expiry: room sessions named
  `ethicapp-s<session>-p<phase>-g<group>`, their messages, with the
  participants' texts and EthicApp user ids in `participant_id`, and their
  room participants;
- the tutor's (ATS) data in Redis (DB 1). EthicApp closes its tutor sessions
  when each phase ends, so after a normal flow only the owner index
  `user_tasks:<EthicApp user id>` is left: the user's task ids with session
  id and client, and no argument or response text. With the default 24-hour
  session setting, an open session lives 24 hours, the Celery result of a
  task 24 hours after the task ends, and the owner index up to about 49
  hours after each submission. Two days after the freeze, nothing of the
  wiped activities is left there, even without the optional cleanup of
  step 6.7;
- Case Analyst's results in Redis, which expire after an hour; they concern
  cases and designs, which the wipe keeps.

The procedure is ethicapp-ai-additions `deploy/README.md`, "Cleanup after
EthicApp's generic model cutover" (ethicapp-ai-additions#343, PR #344). Its
commands ship in the `poly-backend` and `ats-flask-app` images of
`<ai-additions-release-tag>`, so that release is deployed first, before the
cutover day, with `Deploy EthicApp AI Additions`, `action=deploy`, for the
matching AI Additions target. It is compatible with the EthicApp release
running before the cutover: the tutor echoes `client_context` and, for one
more release, still sends the top-level `sessionId`, `phaseId`, `groupId`
and `userId`; it drops only `questionId`, which the earlier EthicApp
tolerates. It rolls back on its own pin, independently of EthicApp.

Run this step after the reports deadline, since the AI columns of the
reports come from the services when a report is built, and after the dump of
step 4. Targets without AI services (production UVa) skip it, and step 6.7
too.

This step deletes nothing: it stops Polyadic, counts its rooms and dumps
`ai-db`. The deletions, Polyadic's rooms and optionally the tutor's data in
Redis, run in step 6.7, once V57 and V58 have succeeded and while the target
is still closed. So a cutover called off before step 6.4 brings EthicApp
back with its activities and their Polyadic rooms intact (step 8).

```bash
AI_PROJECT=<ai-additions-compose-project>   # ai-additions-stg-uandes or ai-additions-prod-uandes
AI_DIR=<ai-additions-deploy-dir>            # holds apps/ethicapp-ai-additions/generated/compose.env
AI_DB=<ai-db-container>                     # normally "$AI_PROJECT-ai-db-1"; check with docker ps
CLIENT_ID=<ethicapp-platform-client-id>     # ETHICAPP_PLATFORM_CLIENT_ID of the target, default ethicapp-platform

# Docker Compose for the AI Additions target, as dc does for EthicApp.
dcai() {
  (
    cd "$AI_DIR" || exit 1
    set -a
    . apps/ethicapp-ai-additions/generated/compose.env || exit 1
    set +a
    if [ "$COMPOSE_PROJECT_NAME" != "$AI_PROJECT" ]; then
      echo "compose.env in $AI_DIR is for '$COMPOSE_PROJECT_NAME', expected '$AI_PROJECT'" >&2
      exit 1
    fi
    docker compose --project-name "$COMPOSE_PROJECT_NAME" \
      --env-file apps/ethicapp-ai-additions/generated/compose.env "$@"
  )
}

# psql in ai-db, as its superuser, with the container's own user and database.
ai_sql() { docker exec -i "$AI_DB" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 "$@"' sh "$@"; }
```

`ai-db` is the AI Additions stack's PostgreSQL 17 (`postgres:17`). Its
database is `AI_ADDITIONS_DB_NAME` (`ai_additions` on both uandes targets)
and its superuser `AI_ADDITIONS_DB_ADMIN_USER` (`ai_additions_admin`);
Polyadic's tables are in the schema `polyadic_agents`. The service names are
those of the deployment's AI Additions Compose files (`poly-backend`,
`ats-flask-app`, `ai-db`); ethicapp-ai-additions' root development stack
calls the first two `pa-backend` and `at-backend`.

1. Check the release and stop Polyadic, so that no room writes while the
   dump and the cleanup run and no room of a wiped activity stays in memory:

   ```bash
   dcai images poly-backend ats-flask-app
   dcai stop poly-backend
   ```

   Check: both images carry `<ai-additions-release-tag>`.

2. The Polyadic counts before the dump, by client, name form and creation
   before or after the freeze, with the name patterns of the cleanup command
   (`app/ethicapp_room_cleanup.py`):

   ```bash
   FREEZE=$(cat "$ARCHIVE/freeze-start.txt")
   polyadic_counts() {
     ai_sql -At -F ' ' -v freeze="$FREEZE" <<'SQL'
   SELECT 'rooms', coalesce(client_id, '(no-client)') AS client,
          CASE
            WHEN room_name ~ '^ethicapp-s[^-\s]+-p[^-\s]+-g[^-\s]+$' THEN 'positional'
            WHEN room_name ~ '^ethicapp-r[1-9][0-9]*$' THEN 'chat-room'
            ELSE 'other'
          END AS form,
          CASE WHEN created_at < :'freeze'::timestamptz THEN 'before-freeze'
               ELSE 'not-before-freeze' END AS created,
          count(*)
   FROM polyadic_agents.room_sessions
   GROUP BY 2, 3, 4
   ORDER BY 2, 3, 4;
   SELECT 'messages, all', count(*) FROM polyadic_agents.messages;
   SELECT 'Polyadic schema version', max(version::int)
   FROM polyadic_agents.flyway_schema_history WHERE version IS NOT NULL;
   SQL
   }
   polyadic_counts | tee "$ARCHIVE/polyadic-counts-before.txt"
   ```

   The cleanup of step 6.7 reaches the rows of `$CLIENT_ID` only. Read the
   others before going on:

   - `(no-client)` rows of the `positional` or `chat-room` form are rooms
     Polyadic stored before its migration V15 on a stack whose
     `legacy_client_id` placeholder was empty, or while its API ran without
     auth. The cleanup cannot reach them; step 6.7 assigns them to EthicApp's
     client first.
   - `chat-room` rows of `$CLIENT_ID` created before the freeze did not come
     from this target: V56 creates `chat_rooms` empty, so the target's first
     room after the cutover is `ethicapp-r1`. They came from another EthicApp
     database that used these AI services with the same client id (a
     rehearsal stack, for example), and a new room with the same name would
     join their conversation. Step 6.7 deletes them with the positional
     rooms.
   - Rows of other clients belong to other EthicApp deployments and stay.

3. The `ai-db` research dump, before the cleanup (decision K). Polyadic writes
   messages on its own initiative, outside the calls EthicApp makes, so
   EthicApp's tables of external service calls cannot be assumed to hold the
   whole content of its rooms; this dump keeps it:

   ```bash
   cd "$ARCHIVE"
   AI_SET=ai-db-cutover-archive-$(date -u +%Y%m%d-%H%M%S)
   docker exec "$AI_DB" sh -c \
     'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --schema=polyadic_agents --format=custom' \
     > "$AI_SET.dump"
   chmod 0600 "$AI_SET.dump"
   sha256sum "$AI_SET.dump" | tee "$AI_SET.sha256"
   docker exec -i "$AI_DB" pg_restore --list < "$AI_SET.dump" | wc -l
   ```

   Check: the dump is larger than zero and `pg_restore --list` reads it. The
   dump keeps the schema's owner and grants, so step 8 can restore it in
   place. It holds EthicApp user ids and the participants' and agent's
   messages: the storage, retention and access rules of step 4 apply to it
   unchanged.

Polyadic stays stopped until step 6.7. If the cutover is called off before
step 6.4, start it again with `dcai start poly-backend` (step 8).

#### Local restore of the `ai-db` dump

As for the EthicApp archive, on a machine with an encrypted disk, into a
disposable container that listens on localhost only, here PostgreSQL 17 to
match `ai-db`:

```bash
AI_DUMP=/path/to/ai-db-cutover-archive-YYYYMMDD-HHMMSS.dump
sha256sum -c ai-db-cutover-archive-YYYYMMDD-HHMMSS.sha256   # macOS: shasum -a 256 -c
docker run -d --name ai-db-archive \
  -e POSTGRES_PASSWORD=<local-password> -e POSTGRES_DB=ai_additions \
  -p 127.0.0.1:55433:5432 postgres:17
until docker exec ai-db-archive pg_isready -h 127.0.0.1 -U postgres -d ai_additions; do sleep 1; done
docker exec ai-db-archive psql -U postgres -d ai_additions -c "CREATE EXTENSION IF NOT EXISTS pgcrypto"
docker exec -i ai-db-archive pg_restore -U postgres -d ai_additions \
  --no-owner --no-privileges --exit-on-error < "$AI_DUMP"
```

Polyadic's tables are in the schema `polyadic_agents`. A room name of the old
form, `ethicapp-s<session>-p<phase>-g<group>`, gives the session, phase and
group ids of the EthicApp archive, and `messages.participant_id` holds
EthicApp user ids. Remove the container with `docker rm -f -v ai-db-archive`.

### 6. Deployment

1. Pin. Merge the `ethicapp-deployment` pull request that pins the target to
   `<release-tag>` (`/ethicapp-release:pin-deployment`); the AI Additions
   target was pinned and deployed earlier (step 5). It needs the deployment's
   checks: `scripts/validate-env.sh`, `scripts/render-env.sh`,
   `scripts/check-images.sh`.

2. Render without deploying. The `deploy` action of `Deploy EthicApp`
   starts every service right after Flyway, before the design conversion
   can run, so it is not used for the cutover. Run the workflow with
   `action=check-images`, then with `action=render`, for `$TARGET` with its
   usual `deployment_mode` and runner labels. Then, on the host:

   ```bash
   grep -E '^(ETHICAPP|ETHICAPP_STUDENT|MANAGEMENT_CONSOLE|DB_MIGRATIONS|NGINX|AUTH_BACKEND)_IMAGE=' \
     "$DIR/apps/ethicapp/generated/compose.env"
   ```

   Check: the image variables are the `<release-tag>` pins.

3. Pull: `dc pull`. If the registry refuses, log in to `ghcr.io` with the
   deployment's registry credentials, as the workflow does, and pull again.

4. The migration job:

   ```bash
   dc rm -f -s flyway
   time dc up --abort-on-container-exit --exit-code-from flyway flyway
   sql -At -F ' ' -c "SELECT version, description, success FROM flyway_schema_history
                      WHERE version IS NOT NULL ORDER BY installed_rank DESC LIMIT 5"
   wipe_counts | tee "$ARCHIVE/counts-after.txt"
   jobless_shapes | tee "$ARCHIVE/jobless-after.txt"
   ```

   Check: the job exits 0 and its log ends with `now at version v58`; the
   history shows V54 to V58 with `success` true; every "kept" count equals
   `counts-before.txt` and every "wiped" count is 0; `jobless-after.txt`
   has only the shapes that stay, as in step 2's rehearsal. From here on,
   step 8's limits apply.

5. The design conversion, dry run then apply, in one-off containers of the
   new image ("Running it at the cutover" above explains the flags):

   ```bash
   cd "$ARCHIVE"
   DAY=$(date +%Y-%m-%d)
   dc run --rm -T --entrypoint sh -e ETHICAPP_SEED_CANONICAL_ACTIVITIES=false \
     ethicapp -c 'cd /app/backend && exec node scripts/upgrade-designs-to-v2.js --dry-run' \
     > "design-upgrade-dry-run-$TARGET-$DAY.json"
   dc run --rm -T --entrypoint sh -e ETHICAPP_SEED_CANONICAL_ACTIVITIES=false \
     ethicapp -c 'cd /app/backend && exec node scripts/upgrade-designs-to-v2.js --apply --cutover' \
     > "design-upgrade-apply-$TARGET-$DAY.json"
   jq '.counts | {total, converted, changedConcurrently, withShapeErrors, incomplete,
                  authorNamesToKeep, claimTypologiesRewritten, byCompletenessCode,
                  byInputHashOutcome}' "design-upgrade-apply-$TARGET-$DAY.json"
   ```

   Check: the dry run's counts match step 2's last rehearsal, apart from
   designs saved since the copy was taken; read the differences before
   applying. After the apply, `changedConcurrently` is 0 (nobody can save,
   so it should be), and `converted` equals the dry run's `convertible`.
   `dc run` also starts the services `ethicapp` depends on; Flyway finds
   nothing to apply.

   The script runs after V57: it and its modules read none of the tables or
   columns V57 drops, #1380's integration suite runs the upgrade at V57, and
   the local rehearsal of #1381 gave the same counts before and after V57.

6. The designs after the conversion:

   ```bash
   sql -At -F ' ' -c "SELECT coalesce(design->>'schemaVersion', 'not v2') AS format,
                             complete, count(*)
                      FROM designs GROUP BY 1, 2 ORDER BY 1, 2"
   ```

   Check: every design is `ethicapp-design/v2` with `complete` true or
   false, except the shape-error designs the report lists, which stay
   `not v2` with `complete` empty; the false count equals the report's
   `incomplete`.

7. The AI Additions cleanup, on targets with AI Additions, now that V57 and
   V58 have succeeded and before the target takes traffic. Polyadic is still
   stopped (step 5.1).

   1. Rooms without a client. Only when `polyadic-counts-before.txt` has
      `(no-client)` rows of the `positional` or `chat-room` form created
      before the freeze: assign them to EthicApp's client in one
      transaction, as Polyadic's migration V15 does for the rooms stored
      before it when its `legacy_client_id` placeholder is set. Do it only
      when this target's EthicApp is the only EthicApp that used this AI
      Additions stack without a client id (true for each uandes stack, which
      serves one EthicApp target); otherwise leave them, and record their
      count as an open item.

      ```bash
      ai_sql -v client="$CLIENT_ID" -v freeze="$FREEZE" <<'SQL'
      BEGIN;
      UPDATE polyadic_agents.room_sessions
      SET client_id = :'client'
      WHERE client_id IS NULL
        AND created_at < :'freeze'::timestamptz
        AND (room_name ~ '^ethicapp-s[^-\s]+-p[^-\s]+-g[^-\s]+$'
             OR room_name ~ '^ethicapp-r[1-9][0-9]*$');
      COMMIT;
      SQL
      ```

      Check: `UPDATE <n>`, with `n` the sum of those `(no-client)` rows. The
      `ai-db` dump of step 5.3 still holds them without a client.

   2. The Polyadic cleanup, a dry run first, then the deletion, the counts
      again, then Polyadic started:

      ```bash
      dcai run --rm --no-deps poly-backend \
        python -m app.ethicapp_room_cleanup --client-id "$CLIENT_ID" --name-form both \
        --created-before "$FREEZE" | tee "$ARCHIVE/polyadic-cleanup-dry-run.txt"
      dcai run --rm --no-deps poly-backend \
        python -m app.ethicapp_room_cleanup --client-id "$CLIENT_ID" --name-form both \
        --created-before "$FREEZE" --execute | tee "$ARCHIVE/polyadic-cleanup.txt"
      polyadic_counts | tee "$ARCHIVE/polyadic-counts-after.txt"
      dcai start poly-backend
      ```

      The command prints counts only: room sessions removed per name form,
      how many of them were active, messages, room participants, and the
      client's room sessions it kept. `--name-form both` deletes the room
      sessions of EthicApp's client named `ethicapp-s<session>-p<phase>-g<group>`
      or `ethicapp-r<chatRoomId>`, with their messages and participants, in
      one transaction. At this point the target has opened no chat room, so
      every `ethicapp-r` room of its client came from another database (step
      5.2). `--created-before` keeps anything created after the freeze. A
      second run finds nothing to remove.

      Check: for each form, the dry run's count equals the `before-freeze`
      rows of `$CLIENT_ID` in `polyadic-counts-before.txt` (plus those item 1
      assigned), and the `--execute` run reports the same numbers as
      removed. In `polyadic-counts-after.txt`, `$CLIENT_ID` has no
      `positional` and no `chat-room` row, and `(no-client)` has none of
      either form unless item 1 left them by decision. If `$CLIENT_ID` still
      has `chat-room` rows (`not-before-freeze`: something wrote to Polyadic
      with EthicApp's client id while the target was closed, such as another
      stack pointed at these AI services), find and stop that writer, run
      the cleanup again with `--name-form chat-room` and without
      `--created-before`, and do not open the target until the count is 0.

   3. The tutor's data in Redis, optional. Without it, the data expires
      within about 49 hours of the last submission (step 5's list). To
      remove it now, a dry run and then the deletion (the tutor keeps
      running):

      ```bash
      dcai exec ats-flask-app \
        python -m modules.sessions.client_session_cleanup --client-id "$CLIENT_ID" \
        --created-before "$FREEZE" | tee "$ARCHIVE/tutor-cleanup-dry-run.txt"
      dcai exec ats-flask-app \
        python -m modules.sessions.client_session_cleanup --client-id "$CLIENT_ID" \
        --created-before "$FREEZE" --execute | tee "$ARCHIVE/tutor-cleanup.txt"
      ```

      For EthicApp's client it removes the open sessions (their history and
      per-task keys), the Celery results of those sessions' tasks and of the
      tasks the owner index names, and the client's owner index entries; a
      user's index is deleted once it is empty, and other clients' entries
      stay. `--created-before` keeps open sessions created at or after the
      freeze with their entries; entries of closed sessions carry no time and
      are removed anyway, which the output notes. The output counts sessions,
      history entries, per-task keys, owner index entries (with users and
      indexes emptied and deleted), kept owner index entries of other clients or
      without a client, and Celery results, as `Would remove` in the dry run and
      `Removed` with `--execute`. The service is `ats-flask-app` in the
      deployment's Compose files (`at-backend` in ethicapp-ai-additions' root
      development stack). ethicapp-ai-additions documents it in `deploy/README.md`,
      "Argumentation Tutor data in Redis", and in `argumentation-tutor/README.md`,
      "Client cleanup".

      Case Analyst needs nothing.

8. Start the services and open the target:

   ```bash
   dc up -d --remove-orphans
   dc ps
   curl -sI "https://<public-host>/" | head -n 5
   dc logs --since 10m ethicapp | grep -i -E 'unhandled|error' | head -n 20
   ```

   The shell has no `NGINX_MAINTENANCE_MODE`, so `nginx` is recreated in
   normal mode. Check: every service is up; `/` answers `302` to
   `/auth/`; the `ethicapp` log shows no unhandled error. The canonical seed
   runs at this start, now on v2 designs, only on targets that set
   `ETHICAPP_SEED_CANONICAL_ACTIVITIES` to `true` (staging): the log shows
   `Canonical activity seed completed.` Elsewhere it shows `Canonical
   activity seed disabled.` The cache
   Redis needs no flush: the student state cache keeps its entries for 5
   minutes, and the services were stopped for longer.

9. AI Additions needs no further step: its release was deployed before the
   cutover (step 5), and its cleanup ran in item 7. The cutover release
   reads a tutor callback's ids from its echoed `client_context` and falls
   back to the top-level ids
   (`callbackIdsOf` in
   `ethicapp/backend/external-services/adapters/ats-feedback.utils.js`); the
   tutor of `<ai-additions-release-tag>` sends both.

   The two copies go in two later releases, in this order:
   - an ethicapp release removes the top-level fallback,
     #1406, once `<ai-additions-release-tag>` or later
     runs on every AI Additions target that serves an ethicapp target
     (staging uandes and production uandes) and step 7's check finds
     `client_context` in every tutor callback since then;
   - after it, an AI Additions release stops sending the top-level copies.
     That one deploys after the ethicapp release on each target and rolls
     back with it.

### 7. Verification on a fresh activity

With test accounts (a teacher and at least three participants, for example
the `@ethicapp.info` training accounts on uandes), run one activity end to
end, once with the teacher's profile language set to Español (Chile) and the
participants' browsers in Spanish, and once with English. On targets with
AI Additions, use a design whose phase enables the tutor and the Polyadic
agent.

1. Designs. The Diseños page lists the converted designs with their titles;
   a complete design offers launch; an incomplete one shows why (a converted
   ranking design, a phase over three semantic differential items). Edit and
   save a launched design: the save succeeds.
2. Launch and join. Launch an activity from a complete semantic differential
   design; the participants join with its code.
3. Phase start. Start the first phase. Participants see its items; the
   dashboard shows the phase.
4. Responses. Each participant answers; one changes an answer and submits
   again. The dashboard shows the latest answers.
5. Chat. Participants of one group exchange messages, and the typing notice
   appears. The teacher sees the messages and the per-room counts. The
   tutor's feedback and the Polyadic agent's messages arrive where enabled.
6. Phases. Advance to the next phase and finish the activity; participants
   are told.
7. Reports. From "Reportes", download the responses report (one per item
   type) and the chat transcript. The responses report has an `iteration`
   column, with 2 for the changed answer; the transcript is organized by
   room; AI service columns are filled where enabled.
8. Takeout. Request "Descargar mis datos" as the teacher and download the
   package. Its manifest says `ethicapp-takeout/v2`, and the activity is an
   `ethicapp-activity-export/v2` document.
9. AI services, on targets that use them. Upload a case or save a design
   and see the Case Analyst analyses arrive. Then, on the host:

   ```bash
   START=$(cat "$ARCHIVE/freeze-start.txt")
   sql -At -F ' ' <<SQL
   SELECT 'tutor callbacks', count(*),
          count(*) FILTER (WHERE raw_payload ? 'client_context') AS with_client_context
   FROM external_service_results
   WHERE service_id = 'argumentation-tutor-system' AND received_at > '$START'
   UNION ALL
   SELECT 'room jobs ' || status, count(*), count(chat_room_id)
   FROM external_service_jobs
   WHERE kind = 'room' AND created_at > '$START'
   GROUP BY status;
   SQL
   ```

   Check: tutor callbacks were received, all with `client_context`; every
   room job carries a `chat_room_id`. On the AI Additions side, Polyadic
   names the room `ethicapp-r<chatRoomId>`, with the `chat_room_id` of its
   room job, and EthicApp's client has no `ethicapp-r` room from before the
   freeze (step 6.7.2), so no name of a new room can lead to an older
   conversation:

   ```bash
   ai_sql -At -F ' ' -v client="$CLIENT_ID" -v start="$START" <<'SQL'
   SELECT room_name, status, created_at > :'start'::timestamptz AS after_freeze
   FROM polyadic_agents.room_sessions
   WHERE client_id = :'client' AND room_name ~ '^ethicapp-r[1-9][0-9]*$'
   ORDER BY created_at;
   SQL
   ```

   Check: every row has `after_freeze` true, and each name's number is the
   `chat_room_id` of one of the room jobs above.
10. The model's tables after the activity:

    ```bash
    sql -At -F ' ' <<'SQL'
    SELECT 'item instances', count(*) FROM item_instances
    UNION ALL SELECT 'responses', count(*) FROM responses
    UNION ALL SELECT 'responses after a resubmission', count(*) FROM responses WHERE iteration > 1
    UNION ALL SELECT 'chat rooms', count(*) FROM chat_rooms
    UNION ALL SELECT 'chat messages', count(*) FROM chat_messages;
    SQL
    dc logs --since 1h ethicapp ethicapp-student management-console | grep -i -E 'unhandled|error' | head -n 20
    ```

    Check: the counts match what the test produced, and the logs show no
    unhandled error. On targets with the tutor, a 400 "No previous analysis"
    from ATS followed by a first analysis (`arguments-fallback`) is expected:
    since #1403 it is the normal path for a resubmission whose tutor session
    has no earlier analysis, as after any restart of `ethicapp`.

Archive or delete the test activity afterwards as the target's practice
requires, and tell the teachers the target is open.

### 8. Rollback limits

Flyway does not roll back. V54 to V56 only add, but V57 drops the legacy
tables that every earlier image reads, so after step 6.4 an earlier release
cannot start on the database as it is. Nothing in AI Additions is deleted
before step 6.7, which runs only after V57 and V58 have succeeded.

| Point reached | Way back | Lost |
| --- | --- | --- |
| Before step 6.4 | Revert the pin, render again (`action=render`), then `dc up -d --remove-orphans`; on targets with AI Additions, `dcai start poly-backend` (stopped in step 5.1) | Nothing |
| After step 6.4, before step 6.7 | Restore the step 4 set (below), revert the pin and deploy the earlier release; `dcai start poly-backend` | Nothing written by users, since the target was closed |
| After step 6.7, before step 6.8 | The same, and restore the `ai-db` set of step 5 in place of starting Polyadic | Nothing written by users. If the optional tutor cleanup (6.7.3) ran, the tutor sessions of phases left open: a participant who resubmits there gets a first analysis, not a comparison, as after any restart |
| After step 6.8 | The same restores | Everything written after the freeze, in EthicApp and in Polyadic |

The restore, with the application services stopped and `$SET` the archive set of step 4:

```bash
dc stop ethicapp ethicapp-pdf-worker ethicapp-student auth-backend management-console
( cd "$KIT" &&
  BACKUP_DB_CONTAINER="$DB" \
  PGHOST=localhost PGPORT=5432 PGUSER=postgres PGDATABASE=ethicapp PGSSLMODE=disable \
  PGPASSWORD="$(docker exec "$DB" printenv POSTGRES_PASSWORD)" \
  UPLOADS_PATH="$UPLOADS" RESTORE_UPLOADS=true \
  ./production-restore.sh "$ARCHIVE/$SET.dump" "$ARCHIVE/$SET-uploads.tar.gz" )
```

The database returns to V53 with its v1 designs and its activities, and the
uploads directory is replaced by the archive. Everything written after the
freeze is lost: accounts created, cases and their files, design edits,
activities with their responses and chat, takeout packages built and
analyses received. Before restoring a target that has been open, tell its
teachers to download what they made since the cutover.

The Polyadic rows deleted in step 6.7 come back from the `ai-db` set, so the
restored activities keep their Polyadic data and the AI report columns that
depend on it; rooms that step 6.7.1 assigned to EthicApp's client go back to
having none. With `poly-backend` stopped, the dump replaces the
`polyadic_agents` schema in place, with its owner and grants:

```bash
dcai stop poly-backend
docker exec -i "$AI_DB" sh -c \
  'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --exit-on-error' \
  < "$ARCHIVE/$AI_SET.dump"
dcai start poly-backend
```

Rooms Polyadic opened after the cutover (`ethicapp-r` names) go with the
schema, as their activities go with the EthicApp restore. AI Additions
itself needs no rollback: `<ai-additions-release-tag>` still sends the
top-level ids the earlier EthicApp reads.

A problem found after the target opens is fixed forward with a `.N`
release whenever possible; the restore is for a release that cannot run.

### 9. Deployment record

Each target's cutover gets session records in `ethicapp-deployment`,
following `docs/sessions/README.md`: a record for the pin (not deployed),
then one for the deployment, as for `v2026.12.20.1`
(`docs/sessions/2026-12-20-03-...` and `2026-12-20-05-...`). The deployment
record holds:

- Summary: the target, the releases (ethicapp-main `<release-tag>` and its
  commit; the AI Additions release), the window in UTC, and that every
  activity was deleted.
- Changes: the manifest pins; the contract copy (byte-identical, or what
  changed); values and secrets (none expected); migrations V54 to V58 with
  what V57 and V58 delete and keep.
- Effects on users: activities deleted; designs converted, with the
  incomplete ones by completeness code; launched designs editable; the
  takeout in `ethicapp-takeout/v2`.
- Published images, with their digests.
- Findings: the freeze gate; `counts-before.txt` and `counts-after.txt`; the
  research archives, the EthicApp set of step 4 and, on targets with AI, the
  `ai-db` set of step 5, with their file names, sizes, SHA-256, the location
  of every copy and their deletion date (the dump date plus 24 months,
  decision K), never their contents; the job-less AI callback results by
  shape (step 2's `rehearsal-jobless-before.txt` and
  `rehearsal-jobless-after.txt`, and `jobless-after.txt` of step 6.4); the
  `counts` of the dry run and the apply reports, compared with step 2's
  rehearsal; `polyadic-counts-before.txt`, the `UPDATE` count of step 6.7.1
  or that it was not needed, the outputs of the Polyadic cleanup and
  `polyadic-counts-after.txt`, and the counts of the tutor's Redis cleanup
  (dry run and execution) or that it was skipped; how long the migration job
  and the conversion took; the Flyway log lines.
- Validation: each check of step 7 in each language, and what was not
  checked.
- Open items: the removal of the tutor fallback (step 6.9); rooms without a
  client left by step 6.7.1, if any (count only); the number of
  teachers still to split a phase or fix a design (counts only); the
  deletion of both research archives and every copy on the dump date plus
  24 months; the next target.
- Rollback: step 8's limits with the name of the target's archive set.

The design upgrade reports (the dry runs of step 2 and step 6.5, and the
apply report) go beside the record, in `docs/sessions/<record-name>/`, as
epic #1321 asks: the repository is private, and the reports hold ids and
codes only. The record never holds the dump, emails, names or secrets.

## PostgreSQL Major Version Upgrade

This moves one target's EthicApp database from PostgreSQL 16 to 18 (epic
#1485): a backup set taken on 16, a new data volume, a restore into 18, and
the old volume kept as the rollback point. The analysis behind the method is
in #1295. Staging uandes goes first; production uandes and UVa follow, each
in a window of its own, before the production cutover of roadmap #1294.
No EthicApp release carries it: the target keeps its images and changes only
its `postgresql` image and volume.

Why a dump and restore: from 18 on, the official image keeps its data under
`/var/lib/postgresql/18/docker` and refuses to start on a data directory at
`/var/lib/postgresql/data`, where the 16 image keeps it. The databases are
small (production uandes's daily dump is about 2.6 MB), so a dump and
restore takes seconds, rebuilds every index under the new image's C library,
and leaves the old volume untouched. `pg_upgrade` would save nothing at that
size.

### What the target needs

- `ethicapp-deployment` with `compose.postgresql_data_volume` (its
  `apps/ethicapp/compose/README.md`, "PostgreSQL Data Volume"): the target's
  manifest chooses `postgres-data` at the old path, or `postgres-data-18` at
  `/var/lib/postgresql`, and the render refuses a PostgreSQL tag that does not
  match the volume.
- The backup kit built from a commit that includes #1488 (`npm run
  backup:package`), extracted into a directory of its own on the host. Its
  restore script checks the archive and the server's version before it drops
  the database. The kit's `.env` is not needed: the commands below pass the
  variables.
- The command conventions of "Generic Model Cutover" above: `TARGET`,
  `PROJECT`, `DIR`, `DB`, `KIT` and the `dc` and `sql` functions, in one bash
  shell on the target's host. Never run `dc down -v` while the old volume is
  kept: Compose removes the project's volumes, the old one included.
- A working directory for the counts and the set:

  ```bash
  WORK=<work-dir>                  # created empty for this upgrade, on the host
  mkdir -p "$WORK" && chmod 0700 "$WORK"

  # Exact row counts of every table in the public schema, one per line.
  table_counts() {
    sql -At <<'SQL'
SELECT format('%s %s', c.relname,
       (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM public.%I', c.relname),
                                            false, true, '')))[1]::text)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
ORDER BY c.relname;
SQL
  }
  ```

### 1. Before the window

1. Pull request. In `ethicapp-deployment`, change the target's manifest:
   `external_images.postgresql` to tag `18` with its digest
   (`scripts/pin-image-digests.sh <manifest> --write`) and
   `compose.postgresql_data_volume: "postgres-data-18"`. Run the
   deployment's checks (`scripts/check-images.sh`, `scripts/render-compose-env.sh`)
   and leave it unmerged: a deploy of it before step 3 would start
   PostgreSQL 18 on an empty volume.

2. Collation check on the running target:

   ```bash
   sql -At -F ' ' -c "SELECT datname, datcollversion, pg_database_collation_actual_version(oid)
                      FROM pg_database WHERE datallowconn ORDER BY datname"
   ```

   Two different versions on a row mean the volume was created under another
   C library than the one the image runs now (the 16 image moved from Debian
   bookworm to trixie). Text indexes may then be ordered under the old rules.
   The restore of step 3 rebuilds them; record the row in the deployment
   record.

3. Rehearsal on a copy, on the target's host: a disposable PostgreSQL 18
   container on a network of its own, with no published port. Take the copy
   with the kit under its own prefix, or use the newest daily set.

   ```bash
   REH=ethicapp-pg18-rehearsal
   ( cd "$KIT" &&
     BACKUP_DB_CONTAINER="$DB" BACKUP_DIR="$WORK" BACKUP_PREFIX=pg18-rehearsal \
     BACKUP_UPLOADS=false BACKUP_RETENTION_COUNT=1 \
     PGHOST=localhost PGPORT=5432 PGUSER=postgres PGDATABASE=ethicapp PGSSLMODE=disable \
     PGPASSWORD="$(docker exec "$DB" printenv POSTGRES_PASSWORD)" \
     ./production-backup.sh )
   COPY=$(ls -1 "$WORK"/pg18-rehearsal-*.dump | tail -n 1)
   table_counts > "$WORK/counts-rehearsal-source.txt"

   docker network create "$REH"
   docker run -d --name "$REH-pg" --network "$REH" \
     -e POSTGRES_PASSWORD=rehearsal -e POSTGRES_DB=ethicapp <postgres-18-image-from-the-pull-request>
   until docker exec "$REH-pg" pg_isready -h 127.0.0.1 -U postgres -d ethicapp; do sleep 1; done
   time docker exec -i "$REH-pg" pg_restore -U postgres -d ethicapp \
     --no-owner --no-privileges --exit-on-error < "$COPY"
   docker exec "$REH-pg" psql -U postgres -d ethicapp -c "ANALYZE"
   DB="$REH-pg" table_counts > "$WORK/counts-rehearsal-copy.txt"
   diff "$WORK/counts-rehearsal-source.txt" "$WORK/counts-rehearsal-copy.txt"
   docker run --rm --network "$REH" -e PGHOST="$REH-pg" -e PGUSER=postgres \
     -e PGPASSWORD=rehearsal -e PGDATABASE=ethicapp \
     "$(dc config --images | grep ethicapp-db-migrations)" info
   docker rm -f -v "$REH-pg" && docker network rm "$REH"
   rm -f "$COPY"
   ```

   Check: `pg_restore` exits 0; `diff` prints nothing, unless rows were
   written between the dump and the count; Flyway `info` shows the target's
   current version with nothing pending. Note how long the restore took.

### 2. Window start

1. Close the target. Announce the window to its teachers first.

   ```bash
   dc stop ethicapp ethicapp-pdf-worker ethicapp-student auth-backend management-console
   NGINX_MAINTENANCE_MODE=true dc up -d --no-deps nginx
   ```

   Check: the target's URL answers `503` with the maintenance page.

2. The backup set, on PostgreSQL 16, under a prefix that the daily retention
   does not prune:

   ```bash
   ( cd "$KIT" &&
     BACKUP_DB_CONTAINER="$DB" BACKUP_DIR="$WORK" BACKUP_PREFIX=ethicapp-pre-postgresql-18 \
     BACKUP_UPLOADS=false \
     PGHOST=localhost PGPORT=5432 PGUSER=postgres PGDATABASE=ethicapp PGSSLMODE=disable \
     PGPASSWORD="$(docker exec "$DB" printenv POSTGRES_PASSWORD)" \
     ./production-backup.sh )
   SET=$(ls -1 "$WORK"/ethicapp-pre-postgresql-18-*.dump | tail -n 1)
   sha256sum "$SET" | tee "$SET.sha256"
   table_counts > "$WORK/counts-before.txt"
   sql -At -c "SELECT max(version::int) FROM flyway_schema_history WHERE version IS NOT NULL"
   ```

   The uploads stay in place, so the set needs no uploads archive. Copy the
   dump off the host, as for the daily sets.

### 3. Switch

1. Merge the pull request of step 1.1. Run `Deploy EthicApp` with
   `action=check-images`, then with `action=render`, for `$TARGET` with its
   usual `deployment_mode` and runner labels. Never `action=deploy` here: it
   would start the application on an empty database. Then:

   ```bash
   grep -E '^POSTGRESQL_(IMAGE|DATA_VOLUME|DATA_MOUNT)=' "$DIR/apps/ethicapp/generated/compose.env"
   ```

   Check: the 18 digest, `postgres-data-18` and `/var/lib/postgresql`.

2. Start PostgreSQL 18 on the new volume:

   ```bash
   dc pull postgresql
   dc up -d --no-deps postgresql
   until docker exec "$DB" pg_isready -h 127.0.0.1 -U postgres -d ethicapp; do sleep 1; done
   sql -At -c "SHOW server_version"
   docker inspect "$DB" --format '{{range .Mounts}}{{.Name}} {{.Destination}}{{"\n"}}{{end}}'
   ```

   Check: version 18; the only mount is `${PROJECT}_postgres-data-18` at
   `/var/lib/postgresql`. The old volume, `${PROJECT}_postgres-data`, is not
   mounted and still exists (`docker volume ls`). `pg_isready -h 127.0.0.1`
   waits for the final server; the image's first start runs a temporary one
   on the socket only.

3. Restore and check:

   ```bash
   ( cd "$KIT" &&
     BACKUP_DB_CONTAINER="$DB" RESTORE_UPLOADS=false PRODUCTION_RESTORE_FORCE=true \
     PGHOST=localhost PGPORT=5432 PGUSER=postgres PGDATABASE=ethicapp PGSSLMODE=disable \
     PGPASSWORD="$(docker exec "$DB" printenv POSTGRES_PASSWORD)" \
     ./production-restore.sh "$SET" )
   sql -c "ANALYZE"
   table_counts > "$WORK/counts-after.txt"
   diff "$WORK/counts-before.txt" "$WORK/counts-after.txt"
   dc run --rm flyway
   ```

   Check: the restore logs "Archive dumped from PostgreSQL 16..." and "server
   major version 18", then "Database restored successfully"; `diff` prints
   nothing; Flyway exits 0 with "Schema "public" is up to date" at the version
   of step 2.2.

### 4. Reopen and verify

1. Run `Deploy EthicApp` with `action=deploy` for `$TARGET`. It starts every
   service and brings NGINX back to normal proxying; its Flyway run finds
   nothing to apply, and no application image changes.
2. Check, on the target's URL: a teacher signs in and sees their cases and
   designs; an activity opens, and a participant joins and answers; a takeout
   package downloads; the service logs show no unhandled error. On the host,
   `sql -At -c "SHOW server_version"` reports 18.

### 5. After

- Keep the old volume and the set until a date stated in the deployment
  record, then remove the volume in a later session:
  `docker volume rm "${PROJECT}_postgres-data"`.
- Record the target's upgrade in `ethicapp-deployment` (`docs/sessions/`):
  the collation check, the rehearsal's restore time, the set's checksum, the
  counts compared (as counts, never rows), the run ids, and the date the old
  volume may go.

### 6. Rollback

Before step 4, nothing has been written on 18: revert the deployment pull
request, render again (`action=render`), run `dc up -d --no-deps postgresql`,
which starts 16 on the old, untouched volume, and reopen with step 4.

After step 4, the same steps lose everything written on 18. A dump taken on
18 cannot be restored into 16, and the kit refuses it. Fix forward whenever
possible; if the target must go back, tell its teachers to download what
they made since the upgrade first.

### AI Additions

The AI Additions database (`ai-db`, PostgreSQL 17) moves to 18 by the same
method in its own step, ethicapp-ai-additions#350.

## Takeout Import

A teacher can import a takeout package, downloaded from this installation or
from another one, into their account from the profile page (epic #1460). The
package is uploaded to `ethicapp` through NGINX and imported in the background
by the `ethicapp` web process. It needs migrations V62 and V63, and the
`ethicapp`, `nginx`, `db-migrations` and `management-console` images of the
same release: an older `nginx` image keeps the 20 MB body size on the upload
route, and cuts any larger package with a bare HTML `413`.

### What operators set

One variable, given to both the `ethicapp` and the `nginx` containers (it is in
the `ethicapp/.env` and `nginx/.env` projections of the contract):

| Variable | Unit | Default | Read by |
| --- | --- | --- | --- |
| `ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES` | bytes | `104857600` (100 MiB) | `ethicapp` (the upload and the package reader); `nginx` (the body size of the upload route, rendered at startup) |

Leave it unset to keep the default; the largest real takeout known when the
import was built was 16 MB. A value that is not a positive integer falls back
to the default in both containers, each with a warning in its log. NGINX logs
the limit and the body size it renders at startup ("Takeout import uploads:
packages up to ... bytes, request bodies up to ... bytes."), so an operator can
check that both containers got the same value. The development
`nginx/conf.d/dev.conf` does not read it: it has fixed values for the default.

The import needs no other variable, service, volume or secret. A reverse proxy
or load balancer in front of NGINX must also accept request bodies of the
limit plus 1 MiB on `/takeout/imports`, and must not time out an upload that
takes several minutes: 100 MiB over a 2 Mbit/s uplink takes about seven
minutes.

### The upload at the edge

Only `POST /takeout/imports` gets the larger body size; every other route
keeps 20 MB. NGINX matches the path in any letter case and with a trailing
slash, as Express does, and checks the session before proxying, as for every
other `ethicapp` route.

| Request | Answered by | Response |
| --- | --- | --- |
| No session (body within the route's size) | NGINX | `401` with `{"status":"expired"}` |
| A package up to the limit | `ethicapp` | `202` with the import |
| A package over the limit, body up to the limit plus 1 MiB | `ethicapp` | `413` with `{"error", "code": "PACKAGE_TOO_LARGE", "maxBytes"}` |
| A body over the limit plus 1 MiB | NGINX | `413` with the same JSON shape and code; when the browser declares the size (`Content-Length`, as it does for a file upload), NGINX answers as soon as it reads the request headers, without proxying the body |

The 1 MiB margin covers the multipart framing around the file, a few
kilobytes, so the teacher gets `ethicapp`'s answer for a file just over the
limit. The other refusals of the route are in "Import codes" in
`canonical-schemas/takeout/README.md`.

NGINX does not buffer the request body on this route
(`proxy_request_buffering off`). It streams the package to `ethicapp` as it
arrives, and `ethicapp` writes it straight to the protected uploads volume, so
NGINX needs no temporary disk space for imports. When the teacher's connection
drops, `ethicapp` sees the request end early and deletes the partial file. The
route's timeouts are 120 seconds each (`client_body_timeout`,
`proxy_send_timeout`, `proxy_read_timeout`). They bound the wait between two
reads or writes, not the whole upload: a slow connection that keeps sending is
never cut, and one that stalls for two minutes is.

### Where packages are stored

On the protected uploads volume (`UPLOADS_PATH`), as
`takeout-imports/<user_id>/<import_id>.zip`; while the upload is in progress
the file is `<import_id>.zip.partial` in the same folder, renamed when the
upload is complete. No HTTP route serves these files. The package reader reads
the zip in place: nothing is extracted to a temporary folder.

### Retention and timeouts

The values are constants in
`ethicapp/backend/services/takeout-import/import-retention.js`; only the
package size is configurable.

| Rule | Value |
| --- | --- |
| Imports in progress (uploaded or processing) per teacher | 1; a second upload is refused with `IMPORT_IN_PROGRESS`, and its file is deleted |
| Uploaded package | Deleted as soon as its import ends, completed or failed |
| Import record (progress, error code, summary) | Kept 30 days after the import ended, then deleted |
| Processing | One package at a time per `ethicapp` process; due imports are looked for every 15 seconds |
| Lease | An import that stops reporting progress for 10 minutes (its process died) is claimed again |
| Time limit | An import still in progress 24 hours after its upload fails with `IMPORT_TIMED_OUT` |
| Orphan sweep | Files under `takeout-imports/` that no import owns (an upload abandoned half-way, a package whose record is gone) are deleted, at most every 15 minutes, once they have not been modified for an hour |

### Disk space

An import uses space on the protected uploads volume only:

- the package itself, up to `ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES`, from the
  upload until the import ends;
- the PDF of each imported case, written to `cases/<case_id>/case.pdf`. The
  package stores the PDFs uncompressed, so together they are at most the
  package's size;
- the rendered pages of those PDFs. The import queues a render for each case
  instead of copying the package's pages, and the PDF render worker writes
  them (PNG pages at `PDF_RENDER_DPI`, at most `PDF_RENDER_MAX_PAGES` pages per
  PDF, and a manifest), about as much space as the pages the package carried.

Plan for about twice the package's size free while an import runs: the package
plus what it writes. When it ends the package is deleted, and the cases' PDFs
and pages stay, about the package's size. Uploads from several teachers can
wait on disk at the same time, one per teacher, while the processor imports
them one by one. A full disk fails the import with `STORAGE_ERROR`, and the
system's code (`ENOSPC`) goes to the `ethicapp` log. A case or design already
in the account (`already-present`) writes nothing, so importing the same
package again needs space only for the upload.

### Forgetting a teacher

Forgetting a teacher in the management console deletes their imports, and
queues the packages still on disk for deletion with the account's other files.
An import that is being processed at that moment finds its record gone at its
next progress write and stops.

## Health Diagnostics Targets

`MNG_HEALTH_CHECK_TARGETS` is the allowlist used by the management-console
health diagnostics to check DNS resolution and outbound connectivity. The
console only contacts the hosts listed here; requests to the diagnostics API
cannot add or change targets.

The value is a comma-separated list of `label=host:port` entries:

```text
MNG_HEALTH_CHECK_TARGETS=smtp=smtp.gmail.com:465,openai=api.openai.com:443
```

| Rule | Detail |
| --- | --- |
| Label | Lowercase letters, digits and hyphens, up to 40 characters, unique per list. |
| Host | Hostname or IP address, without scheme, credentials or path. Write IPv6 addresses as `[address]:port`. |
| Port | Integer from 1 to 65535. |
| Size | At most 20 entries. |

Invalid, duplicate or excess entries are ignored and reported as warnings when
the management-console starts. When the variable is unset or empty, no targets
are checked.

List the external dependencies whose failure would break the platform, such as
the SMTP relay configured in `SMTP_HOST`/`SMTP_PORT` for `auth-backend` and the
AI provider endpoints reached by external-service adapters. management-console
does not receive `SMTP_HOST`, so the SMTP relay has to be listed explicitly.

The diagnostics page (`/mng/diagnostics`) and how to read its DNS and
connectivity results are described in
[`health-diagnostics-runbook.md`](./health-diagnostics-runbook.md).

## Production Backups

Host-level PostgreSQL and protected uploads backups are handled by
[`scripts/production-backup.sh`](../scripts/production-backup.sh). The default
retention keeps the latest 7 script-created backup sets. Each set includes a
PostgreSQL custom-format dump and a protected uploads tar archive, with backup
paths, sizes, failures, and pruning actions logged to stdout/stderr for cron or
monitoring capture.

For image-based deployments, publish the minimal host-side kit generated by
`npm run backup:package` and install that archive on the production host.
Operators should run the included script through cron and keep secrets in the
package-local `.env` file outside version control. Use
[`production-backup-runbook.md`](./production-backup-runbook.md) for cron
installation, variables, verification, restore testing, and alerting guidance.
