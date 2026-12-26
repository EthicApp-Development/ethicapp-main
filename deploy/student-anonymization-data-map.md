# Student Anonymization Data Map

This document records the student-linked personal data fields reviewed for the
scheduled anonymization process and for forgetting a student on demand from
the management console (#876), which run the same per-account step. It is
intended to support privacy reviews and to keep the operational job aligned
with the schema. "Forgetting a Teacher" covers what the console does, on top
of that step, when it forgets a teacher (#877).

The anonymization job is owned by `management-console` because it is a platform
administration task. Legacy EthicApp remains the passive owner of several
affected pedagogical tables.

## Excluded Accounts

The scheduled job selects the students whose `users.anonymized_at` is NULL
and whose `users.is_test_account` is false (V53, #1335). An administrator
marks a student or teacher account as a test account in the management
console, for accounts kept for teacher trainings; the job leaves their data
as it is, and records how many it skipped in
`student_anonymization_runs.skipped_test_accounts`. Forgetting a marked
account from the console still runs the per-account step on it. The periodic
deletion of test accounts' data is #1336. How to review the marked accounts
before a window is in `deploy/student-anonymization-maintenance-runbook.md`
("Review Test Accounts").

## Manual Inventory Query

Run this query against PostgreSQL to list tables that reference `users` and the
candidate text-like columns in those tables:

```sql
WITH user_refs AS (
    SELECT
        tc.table_schema,
        tc.table_name,
        kcu.column_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name
     AND tc.table_schema = kcu.table_schema
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_name = tc.constraint_name
     AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY'
      AND ccu.table_name = 'users'
),
text_columns AS (
    SELECT
        table_schema,
        table_name,
        string_agg(
            column_name || ' ' || data_type,
            ', '
            ORDER BY ordinal_position
        ) AS text_columns
    FROM information_schema.columns
    WHERE data_type IN (
        'text',
        'character varying',
        'character',
        'inet',
        'jsonb'
    )
    GROUP BY table_schema, table_name
)
SELECT
    ur.table_name,
    string_agg(ur.column_name, ', ' ORDER BY ur.column_name) AS user_ref_columns,
    tc.text_columns
FROM user_refs ur
LEFT JOIN text_columns tc
  ON tc.table_schema = ur.table_schema
 AND tc.table_name = ur.table_name
GROUP BY ur.table_name, tc.text_columns
ORDER BY ur.table_name;
```

The same inventory, with each foreign key's `ON DELETE` rule and the user id
columns that have no foreign key, is kept as code in
`management-console/backend/services/user-references.js`. The deletion of a
never-activated account uses it to refuse accounts that any table still
references, and its integration test fails when a migration adds a reference
to `users` that the list does not name.

## Coverage Decisions

| Table and fields | Production reachability | Decision | Current coverage |
| --- | --- | --- | --- |
| `users.name`, `users.firstname`, `users.lastname`, `users.mail` | Core account profile for student login and activity membership. | In scope. Replace with deterministic anonymous values. | Covered by the job. |
| `users.pass`, `users.password_bcrypt`, `users.active`, `users.email_confirmed`, `users.session_version`, `users.anonymized_at`, `users.anonymization_run_id` | Core account and session state. | In scope. Disable account, clear credentials, invalidate sessions, and mark run metadata. | Covered by the job. |
| `users.sex`, `users.last_login_at` | Demographic and activity metadata. | In scope. Clear during anonymization. | Covered by the job. |
| `users.profile_image_path`, `users.profile_image_topbar_path` | Teacher/student profile image references served through protected uploads. | In scope. Null stored paths and delete the files. | Covered by the job. Since #877 the step records the files in `upload_deletion_requests` and ethicapp deletes them in the background; images orphaned before #877 are tracked in #552. |
| `users.created_at` | Account creation time (V28); NULL for accounts created before it was recorded. | Retain. It does not identify anyone and keeps the account's age for audits. | No action needed. |
| `users.is_test_account` | Whether an administrator marked the account as a test account (V53, #1335). | Retain. A flag, not personal data, and not a reference to a user; the scheduled job skips accounts where it is true. | No action needed. Forgetting a marked account leaves the flag as it was. |
| `responses.body` (rows with the student's `user_id`) | The generic model's responses (V56, epic #1364), one row per submission and iteration. The body follows its response schema; for `semantic-differential-response/v1` it holds `value`, the point picked, and an optional plain-text `justification`. | In scope. Replace the free-text fields of the body with the placeholder and keep the rest, so the body still follows its schema. See "Response Bodies of the Generic Model". | Covered by the job (#1370), every iteration, through `idx_responses_user` (V56). The event counts the bodies that changed (`responses bodies redacted`); a response without a justification is not written. |
| `chat_messages.content`, `content_type` (rows with the student's `user_id`) | The generic model's group chat (V56), in rooms of one phase and group. `content_type` is `text/plain` or `text/markdown`. | In scope. Replace the content with the placeholder, stored as `text/plain` (a line of asterisks would render as a horizontal rule in Markdown). | Covered by the job (#1370), through `idx_chat_messages_user` (V56). |
| `item_instances`, `chat_rooms`, `chat_messages.item_instance_id`, `parent_id` | The items of a phase, copied from the design, and the rooms and threads of the chat. | Retain. Design content and ids, no user id and no student text. | No action needed. |
| `item_instance_revisions`, `phase_restarts` | The definitions of an item instance's revisions and the log of phase restarts (V59, epic #1414), written by the teacher. | Retain. Design content, counts and the teacher's id and reason, no student id and no student text. | No action needed. |
| `sesusers.device` | Session join metadata supplied by student clients. | In scope. Clear because it can identify a device or client context. | Covered by the job. |
| `external_service_results.raw_payload`, `sanitized_payload`, `adapter_result` (rows with the student's `user_id`) | AI service callbacks correlated to the student's work. See "AI service payload inventory". | In scope. Replace every string with the placeholder, except under the kept identifier keys (V44, V61); keep the structure, numbers and rows. | Covered by the job (#876). Callbacks that arrive later are written with their strings already replaced (V31 triggers). |
| `external_service_jobs.outbound_payload` (rows with the student's `user_id`) | Never set by the current adapters (always NULL). | In scope should it ever be set. Same replacement. | Covered by the job (#876), and by the V31 triggers for later writes. |
| `external_service_jobs`, `external_service_results`: `user_id`, `group_id` and the other ids | Destination of AI service work. | Retain. Ids only; the user id points to the anonymized account. | No action needed. |
| `external_service_jobs.instantiation_report`, `provider_reference` | Session-creation reports of the tutor and Polyadic, and Polyadic room names made of ids. | Retain. They carry case text and settings, no student text. | No action needed. |
| Argumentation Tutor (AI Additions): sessions, history, task keys and Celery results in Redis | The student's arguments and the tutor's analyses, for 24 hours. | In scope. Erased by `DELETE /argumentation-tutor/api/v2/users/{id}/data`. | Erasure request recorded by the job; sent by ethicapp in the background (#876). |
| Polyadic Agents (AI Additions): `messages` | The student's chat messages, with no expiry; agent replies that name or quote them. | In scope. Erased and redacted by `DELETE /polyadic-agent/api/participants/{id}/data`. | Erasure request recorded by the job; sent by ethicapp (#876). Messages forwarded before #876 carry no `participant_id` and are not found. |
| `chat_messages.content` of external agent rows (`external_agent_id`); room-level Polyadic results (`user_id` NULL) | Agent replies in the group chat, which can quote a student. | Retain for now. Other students' views and the chat stay consistent; finding a student's words in other rows needs a fragment matcher like Polyadic's. | Not covered, except the `decisions[].reason` of room-level Polyadic results (next row). Known limitation (#876). |
| `external_service_mediation_decisions.record` (`reason`), and `decisions[].reason` in the room-level Polyadic result that carried it | Polyadic's Validator decisions in `contentCoverage` rooms (V46, #1222): references to messages by id, and a reason in the model's words that can name, quote or paraphrase a student. The optional topic coverage (#1233) holds topic ids and message references only, so nothing in it needs erasing. | In scope. In each group the student wrote in, replace the student's names and every run of six or more consecutive words of their messages there with the placeholder, as Polyadic redacts agent replies. | Covered by the job (#1222), before it replaces the student's messages and names (`helpers/mediation-decision-erasure.js`). A record received after the step and before Polyadic's own erasure is stored as sent. Since #1370 the student's messages are read from `chat_messages`, each with its room's group, and a decision is redacted when its group is one the student wrote in, when its room (`chat_room_id`, V56) belongs to such a group, or when one of the student's messages is linked to it in `external_service_mediation_decision_messages` (window, intervention or evidence of a topic; epic #1364, decision C). The group stays the rule, since a reason may name the student in a decision whose window holds none of their messages; the link adds decisions that store neither group nor room, which are redacted with all of the student's messages. The links hold ids only and are kept. |
| `user_erasure_requests` | One row per anonymized account and AI Additions service (V31): ids, status, attempts, an upper-case error code. | Retain. No personal data; it is the record that AI Additions was asked to forget the account. | No action needed. |
| `pass_reset.mail`, `pass_reset.token` | Password reset records keyed by email. | In scope. Delete rows for the original student email before changing it. | Covered by the job. |
| `teamusers.uid`, `teamusers.anon_mask` | Pedagogical membership and anonymous display mask. | Retain. No free-text data; the FK points to an anonymized inactive user. | No action needed. |
| `activity_participant_pseudonyms.user_id`, `number` | The number the teacher's dashboard shows in place of the student's name while names are hidden (V34, #897), one per student and activity, drawn at random. | Retain. A number is not personal data: it is random, means nothing outside its activity, and only the activity's owner reads it. Deleting the account or the session deletes the row (`ON DELETE CASCADE`); forgetting deletes neither. | No action needed. |
| `activity_report_exports.actor_user_id`, `activity_report_exports.effective_user_id`, `activity_report_exports.ip_address`, `activity_report_exports.user_agent`, `activity_report_exports.content_sha256`, `activity_report_exports.metadata` | Audit trail for report export actions. Current production flows are teacher/admin export operations, not student-generated answers. | Out of first student anonymization job. Requires a separate audit-retention policy if operator metadata minimization is desired. | Not covered by the job. |
| `user_passkeys.*` | WebAuthn credentials for management-console administrator users. | In scope as credentials of the account, should any exist. | Deleted by the step since #877; students and teachers have none today. |
| `user_text_acceptances` | Which version of each legal text the account accepted, when, and whether at sign-up or sign-in (V50, #1250): the account id, the document and locale, an `institution_text_versions` id or the SHA-256 of the bundled file, a time and a context. | Retain. No personal data: no name, email, IP address or browser. The record of what was accepted outlives the personal data, and its id names the anonymized account. Deleting a never-activated account deletes its rows (`ON DELETE CASCADE`). | No action needed. The management console's user page says so. |
| `upload_deletion_requests` | One row per file a forgotten account freed (V32): ids, a path relative to the uploads root (`cases/<id>`, `user-profiles/<id>/...`, `takeouts/<user_id>/<request_id>.zip`, `takeout-imports/<user_id>/<import_id>.zip`), status, attempts, an upper-case error code. | Retain. No personal data; it records what ethicapp deleted or kept. | No action needed. |
| Takeout packages: `takeout_requests` and the files `takeouts/<user_id>/<request_id>.zip` under the protected uploads volume | A teacher's downloadable package (V52, epic #1296), kept 7 days once ready. It holds the teacher's activities with their participants' names, pseudonym numbers, responses, chat messages and the AI services' adapter results, and the teacher's designs as stored, whose `metainfo.email` may name an author (fields that come from the designs row, `associatedCase` with its author email among them, are dropped). The rows hold ids, times, a path and a size. | In scope. A package built before the forgetting would keep the student's data out of reach of the step. | Covered by the step (#1304): every request of the teachers whose activities the student took part in (joined, placed in a group, wrote a response or a chat message, or has AI service work in; since #1370 a response of the generic model counts through its item instance's session and a message through its room's) is marked `expired`, also while `requested` or `processing`, so a build in progress records nothing and a ready package stops being served; its `file_path` is cleared and the file recorded in `upload_deletion_requests`. The step locks `takeout_requests` (`SHARE ROW EXCLUSIVE`) until it commits, so a request recorded meanwhile is built afterwards, from the anonymized data. The account's own requests are deleted, with their files. |
| Takeout imports: `takeout_imports` and the files `takeout-imports/<user_id>/<import_id>.zip` under the protected uploads volume | A teacher's import of a takeout package into their account (V62, ethicapp #1461). The package file is the teacher's own upload and is deleted when the import ends; the row holds ids, times, a path and a size, progress counts, an upper-case error code, the package entry a failure belongs to, and a summary with titles and stable codes. Rows are deleted 30 days after the import ends. | In scope for teachers only; a student cannot import. | Covered by the step: the account's own imports are deleted and any package they still name is recorded in `upload_deletion_requests`. An import being processed finds its row gone at its next progress write and stops. |

## Response Bodies of the Generic Model

A response's body follows its response schema (`<type>-response/v<n>`,
`canonical-schemas/items/`), and only some of its strings are free text. The
management console cannot import ethicapp's item type registry, so
`management-console/backend/helpers/activity-text-redaction.js` keeps its own
list of the free-text fields of each response schema (`RESPONSE_TEXT_FIELDS`):
`justification` for `semantic-differential-response/v1`. The step replaces
those fields where they hold a string and leaves the rest of the body as it
is, so the body still follows its schema. A body whose schema the list does
not name is left as it is: replacing every string, as the AI service
payloads are (`redact_jsonb_strings`, V31, V44 and V61), would break types whose
strings are not free text, such as a rankable list's element keys. A guard
test compares the list with the response schemas in `canonical-schemas/items/`
and fails while a schema is missing from it or names a free-text string it
does not list, so the change that adds an item type's response schema says
how its free text is anonymized. Strings with `enum`, `const`, `format` or
`pattern` are not free text.

## Forgetting a Teacher

What forgetting a teacher (#877) does with every column that holds a user id,
in the order of `management-console/backend/services/user-references.js`,
whose `onForget` field records the same decision. The per-account step is the
student's (see the table above); the rows below add what is specific to a
teacher. "Kept" means the row stays as it is and its id now names the
anonymized account.

| Table and column | What it holds for a teacher | Decision |
| --- | --- | --- |
| `sessions.creator` | The activities the teacher ran, with the students' work. | Always kept. Open ones are finished first (#881). Transferred to the recipient, or kept under the anonymized account. |
| `sesusers.uid` | Participation in an activity; teachers normally have none. | Kept; `device` cleared by the step. |
| `teams.leader`, `teamusers.uid` | Student groups; teachers are not members. | Kept. |
| `activity_participant_pseudonyms.user_id` | Students' pseudonym numbers on the dashboard (V34); teachers have none. | Kept, in the teacher's activities too, which keep their numbers when transferred. |
| `responses.user_id`, `chat_messages.user_id` | Text the account wrote in the generic model (V56): a teacher normally has no responses, and has the chat messages posted in rooms (students see them as "Teacher"). | Text replaced with the placeholder by the step (#1370), as for a student; rows kept. |
| `item_instance_revisions.corrected_by`, `phase_restarts.restarted_by` | Who corrected an item instance or restarted a phase of a running activity (V59, epic #1414), with the teacher's reason. | Kept, with the reason, under the anonymized account also when the activity is transferred (append-only, like `ai_service_policy_versions`). |
| `designs.creator` | The teacher's designs. | Deleted when private (`visibility` and the legacy `public` flag), used by no activity (`activity.design`, which stays set although the activity reads its own design snapshot, V56; epic #1364, decision D) and never copied or imported; otherwise transferred or kept. `metainfo.email` and `associatedCase.authorEmail` (a case author's email that older documents hold, saved from the designs list) matching the teacher's email are removed in every design, other teachers' designs included; `metainfo.author` stays. The teacher's kept designs, transferred or not, get the teacher's name in `author_name` (V55, #1353) unless they already have one. |
| `ethical_cases.creator` | The teacher's cases. | Deleted when private, never copied or imported, and used by no design that stays; otherwise transferred or kept. Their files go through `upload_deletion_requests`. |
| `student_anonymization_events.user_id` | The audit of the run that forgot the teacher. | Recorded (run of role `P`). |
| `ai_service_policy_versions.created_by` | Administrators only. | Kept (append-only). |
| `external_service_jobs.user_id`, `external_service_results.user_id` | AI service work the teacher triggered or wrote, such as chat messages forwarded to Polyadic. | Strings of the payloads replaced by the step. |
| `user_erasure_requests.user_id` | AI Additions erasure. | Recorded: one `user-forgotten` request per service, since the teacher's chat messages may have reached Polyadic. |
| `upload_deletion_requests.user_id` | Files freed by the forgetting. | Recorded: the deleted cases' directories, the profile images, and the takeout packages deleted or expired (#1304), the teacher's own and other teachers'. |
| `institution_text_versions.published_by` | Administrators only: who published a version of an installation text (V48). | Kept (append-only, no foreign key). |
| `user_passkeys.user_id` | Credentials. | Deleted by the step. |
| `user_text_acceptances.user_id` | The legal texts the teacher accepted (V50). | Kept, ids and versions only. |
| `takeout_requests.user_id` | The teacher's takeout packages (V52). | Deleted by the step, whatever their status, and their files recorded in `upload_deletion_requests`; a build in progress records nothing. The requests of the other teachers whose packages may hold the teacher are marked `expired` and their files recorded too: the teachers of the activities the teacher took part in, found before the teacher's activities are transferred, and the creators of the cases and designs whose author email is erased (below), found before the teacher's materials are transferred, so a recipient's package is kept. Deleting a never-activated account is refused while it has a request, since the cascade would leave the file behind. |
| `activity_report_exports.actor_user_id`, `effective_user_id` | Audit of report exports the teacher made. | Kept, ids only (#553 tracks their retention). `design_id` becomes NULL if a deleted design had exports, which cannot happen since exports need an activity. |
| `ethical_cases_authors.user_id` | Links an author entry to the account. | Kept; the entry's email is erased (below) and its name stays. |
| `ethical_cases_tags.assigned_by`, `designs_tags.assigned_by` | Who tagged a case or design. | Kept, ids only; deleted with a deleted case or design. |
| `case_analyses.requested_by`, `reviewed_by`, `design_analyses.requested_by`, `reviewed_by` | Who requested or reviewed an AI analysis. | Kept, ids only; deleted with a deleted case or design. |
| `ai_additions_connection.updated_by` | Administrators only. | Kept. |
| `admin_audit_events.admin_user_id`, `target_user_id` | The administrator's actions. | Recorded: `account.forget` with `target_role = 'P'`. |

Author data outside the user id columns:

| Table and fields | Decision |
| --- | --- |
| `ethical_cases.author_firstname`, `author_lastname`, `source_case_author`, `attribution_text`, `designs.source_design_author`, `attribution_text`, `design.metainfo.author` | Kept, in the teacher's materials and in other teachers' copies. The license requires attribution. |
| `designs.author_name` (V55, #1353) | Written by the forgetting: the teacher's first and last names, or the account's name (never the email), read before the account is anonymized, into each kept design of the teacher that has none. ethicapp attributes a design whose creator is anonymized to it, since design documents v2 have no `metainfo.author`. NULL for every design whose creator was never forgotten. |
| `ethical_cases.author_email` equal to the teacher's email (or to an author entry linked to the account) | Replaced with the account's anonymous address, in every case. The render jobs of those cases are queued again, so their manifests lose the email too; a job being rendered at that moment is queued again when it completes. |
| `ethical_case_author.author_email` equal to those emails | Replaced with `anon-author-<id>@anonymous.invalid` (the column is unique and required). Entries left without a case by the deletions are deleted. |
| `design.metainfo.email` and `design.associatedCase.authorEmail` equal to those emails, compared lower-cased | Removed, in every design, other teachers' included. `associatedCase` is a copy of the design's case that the editor saved from the designs list until epic #1296; ethicapp no longer stores it. |
| Takeout packages of the teachers whose cases or designs carried those emails | A package copies a design as stored, so a design's `metainfo.email`, also in a copy of the teacher's design, reaches it (a package built before epic #1296's fix also held `associatedCase.authorEmail`); cases travel without emails, but their creators are included too. Those teachers' requests are marked `expired` and their files deleted (#1304); they can ask for a new package, which no longer holds the email. |
| `activity.design_snapshot` (V56, #1368) and `activity_design_analyses.document` | Not changed. The snapshot is an `ethicapp-design/v2` document, content only, with no `metainfo` and no author email; the analyses are about that content. |
| Case texts and PDFs | Not changed; the terms of service say so (#880). |

## AI Service Payload Inventory

What the AI service tables can hold about a student, per service, reviewed for
#876. All writes go through `ethicapp/backend/services/external-service-jobs.service.js`
and `external-service-room-jobs.service.js`.

Where the rows get a `user_id`:

- `student-response-submitted` jobs (tutor) carry the student; their callback
  results inherit it from the job.
- `chat-message-received` jobs (Polyadic) carry the sender; a Polyadic
  callback correlated to such a job inherits it.
- Polyadic room jobs and the callbacks correlated to them have no `user_id`,
  only the group; callbacks that match no job have no destination ids at all.
- Case and design analysis jobs carry the teacher.

Columns:

| Column | Argumentation Tutor (`argumentation-tutor-system`) | Polyadic Agents (`polyadic-devils-advocate`) |
| --- | --- | --- |
| `external_service_jobs.outbound_payload` | Always NULL. | Always NULL. |
| `external_service_results.raw_payload` | The callback's `payload`, stored whole: `argumentPreview` or `submitted_argument` (the student's argument verbatim), `comparison.initialArgument` and `comparison.revisedArgument`, the tutor's `summary`, `bullets[]`, `message`, `criteria[].value`, `claimTypeRationale`, `unsupportedClaims[].statement` and, in a v19 payload (#1214), `argumentEvaluation`'s per-criterion `fragment` (a quote of the argument) and `reason`, which can quote the student; ids, scores and levels. `argumentEvaluation.kind`, `studentResult.status` and `studentResult.sections[].kind` are fixed values and are kept (#1230). | `{ room, evaluations: [{ agente, respuesta, display_name, mensajes_evaluados, trigger, message_id }] }`: agent replies that can quote students or name them by the name Polyadic was given (a first name or the anonymous mask), and the participants' messages each evaluation saw (`mensajes_evaluados`); `display_name` is the room's guide name, which a teacher may have written. `agente` is the agent's canonical name and `trigger.kind` what made it speak (`message`, `mention`), never user text, and both are kept (#1155, #1230); a trigger's `reason` is replaced. |
| `external_service_results.sanitized_payload` | Never written. | Never written. |
| `external_service_results.adapter_result` | `payload.claimTypeRationale` and `payload.unsupportedClaims[].statement` (paraphrases of the student's claims), `feedbackTitle`, ids; `payload.rubricEvaluation` (#1214: levels, scales and `AF#`/`EV#`/`EX#` ids, no text); `{ status, error }` on failure. `hook` and `status` are kept (#1230). | `hook`, `status`, counts, the room name, and `payload.publishedMessages[]` (`messageId`, `evaluationIndex`, `agentName`, `displayName`); no student text. `agentName` is the agent's canonical name and is kept (#1155), and so are `hook` and `status` (#1230). |

The per-account step replaces every string in those columns, for the rows with
the student's `user_id`, so it does not depend on this inventory staying
complete. The one exception is a string under one of the keys `agente`,
`agentName` (V44, #1155), `hook`, `status`, `kind`, `decision_id` and
`decisionId` (V61, #1230): EthicApp and the AI services put there only
identifiers chosen in code (agent names, hook names, outcome and document
statuses, trigger and document kinds, decision UUIDs), never user or model
text, and the chat transcript reads them to name the agent of each reply and
what made it speak. V61's design notes list where each key appears. A
service must not put user text under those keys, and the management
console's `KEPT_STRING_KEYS` must stay equal to the database function's list,
which its integration suite checks. An AI service can still deliver a callback for work it received
before the student was forgotten. Triggers from V31 replace the strings of any
payload later written for an anonymized user in the same way, with the
placeholder of the run that anonymized the account. A write that races with
the step either waits for it or is rewritten by it, as V31 explains. The feedback the tutor sends to the student is published over the
socket only, never stored.

## Container Logs

The external-services path logs only ids, the service, the hook, statuses,
counts and sizes (#876, `ethicapp/backend/helpers/log-safety.js`): never
callback payloads, adapter results or AI Additions error bodies.

Before #876, ethicapp logged each callback result whole, and some errors with
the AI service's response body attached. The ethicapp container logs written
by earlier releases may therefore hold students' text or the tutor's
paraphrases of it (`claimTypeRationale`, `unsupportedClaims`), which
anonymizing or forgetting a student does not reach. Operators rotate and
expire container logs under their log retention policy; after deploying
#876, logs from before the deployment should not be kept beyond it.

## Remaining Follow-Ups

- Issue #552: purge orphaned profile image files after database paths are nulled, if the
  deployment's storage-minimization policy requires physical deletion from the
  uploads volume.
- Issue #553: define a separate retention/minimization policy for
  `activity_report_exports`, because those rows are audit records for report
  exports and include operator/network metadata rather than student-generated
  response text.
