# Takeout Package Schemas

A takeout package holds everything a teacher owns in EthicApp: their cases with their files, their designs and their activities (epic #1296, roadmap #1294 decisions 10 and 12). It is a zip in one of two formats:

- `ethicapp-takeout/v2` (#1332, epic #1321), which EthicApp writes since design documents v2. Each design is an `ethicapp-design/v2` document (`../design/ethicapp-design-v2.schema.json`), and the manifest records each design's completeness;
- `ethicapp-takeout/v1` (#1296), which EthicApp wrote before. Each design is its legacy v1 document (`../ethicapp-v1.schema.json`), and the manifest records whether it validates against that schema. Packages already downloaded stay in this format, and the takeout import reads them.

This directory defines the documents of both:

| Schema | `schemaVersion` | Document | Format |
| --- | --- | --- | --- |
| `takeout-manifest-v2.schema.json` | `takeout-manifest/v2` | `manifest.json`, at the root of the zip | v2 |
| `takeout-design-envelope-v2.schema.json` | `takeout-design-envelope/v2` | the envelope of each design | v2 |
| `takeout-manifest-v1.schema.json` | `takeout-manifest/v1` | `manifest.json`, at the root of the zip | v1 |
| `takeout-design-envelope-v1.schema.json` | `takeout-design-envelope/v1` | the envelope of each design | v1 |
| `takeout-case-envelope-v1.schema.json` | `takeout-case-envelope/v1` | the envelope of each case | v1 and v2 |
| `ethicapp-activity-export-v2.schema.json` | `ethicapp-activity-export/v2` | one document per activity of the generic item model | v2 |
| `ethicapp-activity-export-v1.schema.json` | `ethicapp-activity-export/v1` | one document per activity of the legacy tables, which V57 removed (#1380) | v1 |

The rendered representation of each case follows `../case-document-representation-v1.schema.json` in both formats. `examples/` holds one directory per schema; the examples of each format describe one package.

## Zip layout

Paths are relative to the root of the zip, with forward slashes. UUIDs are written in lower case.

```text
manifest.json
cases/<caseUuid>/envelope.json             case_envelope         application/json
cases/<caseUuid>/source/case.pdf           case_pdf              application/pdf
cases/<caseUuid>/representation.json       case_representation   application/json
cases/<caseUuid>/rendered/page-<n>.png     case_rendered_page    image/png
designs/<designUuid>/envelope.json         design_envelope       application/json
designs/<designUuid>/design.json           design_document       application/json
activities/<n>/activity.json               activity_document     application/json
```

Both formats use this layout. The second column is the entry's `kind` in the manifest and the third its media type. Each manifest schema ties each kind to its path pattern and media type, the same in v1 and v2. In v2, `design.json` is an `ethicapp-design/v2` document, and only exported designs have a directory (see Manifest).

- `<caseUuid>` is `ethical_cases.case_uuid`, and `<designUuid>` is `designs.design_uuid` (#1297).
- `<n>` in `rendered/page-<n>.png` is the page number, from 1, as the PDF render worker names the files.
- `<n>` in `activities/<n>/` is the activity's position in the package, from 1. Activities have no UUID, and their database id stays out of the path.
- `manifest.json` lists every other entry of the zip once, in `entries`. It does not list itself. An entry may carry its `byteCount` and `sha256`.

## Package contents

The package carries every case and every design whose `creator` is the teacher, archived ones included, and every activity whose session the teacher created. A design that uses another teacher's case carries a reference to that case and none of its files (#1296, review decision 1).

Left out of the package: visibility (roadmap decision 12; an import makes everything private), case and design analyses, cases and designs of other teachers beyond the reference above, participants' emails and devices, the AI services' `raw_payload` (review decision 6), and, in v2, authors' emails: a design document has no `metainfo`, and envelopes name authors by name only.

## Manifest

`manifest.json` of an `ethicapp-takeout/v2` package holds:

- `format`, always `ethicapp-takeout/v2`. A reader that does not know the format refuses the package;
- `generatedAt`;
- `source.baseUrl`, the public base URL of the installation that made the package;
- `teacher.name`, the teacher's name, with no email and no account id;
- `activityFormat`, the format of the package's activity documents: `ethicapp-activity-export/v2`, the generic item model's (epic #1364, decision G; see Activity documents). It is the only format the takeout writes since the legacy activity tables were removed (#1380), and every activity document also names it in `schemaVersion`. The enum still accepts `ethicapp-activity-export/v1`, the activity model of `ethicapp-takeout/v1`, because packages with v1 activity documents were already distributed. The builder behind it is an interface (`ethicapp/backend/services/takeout/activity-exporter.js`);
- `entries`, described above;
- `designs`, one result per design whose creator is the teacher, in the order of their database ids.

The export never blocks on a design (#1296, review decision 2). Each result is one of two shapes, told apart by `exported`.

An exported design (`exported: true`) has its envelope and its document in the package. The result gives:

- `designUuid`, `title` (the document's root title, which may be empty) and `document`, the path of `design.json`;
- `storedFormat`: `ethicapp-design/v2` when the design was stored as v2 and goes out exactly as stored, or `ethicapp-v1` when the cutover left it as a v1 document and the package holds it converted in memory with `upgradeDesignV1ToV2` (#1324);
- `upgradeWarnings`: what that conversion repaired, filled in or dropped, empty for a design stored as v2. Paths point into the stored v1 document, which is not in the package. A converted design gets new phase and item keys each time a package is made;
- `complete` and `completenessErrors`: the design's completeness (epic #1321, decision B), computed on the document the package holds. Launch and design analyses accept only a complete design. A ranking design converted at the cutover is incomplete while the rankable list is not available (`item-type-unavailable`, decision D). Paths point into the exported document.

A design left out (`exported: false`) has no entry in the package. Its stored document is not an `ethicapp-design/v2` document of the right shape, and cannot be converted into one. The result gives its `designUuid`, `title` (the stored document's `metainfo.title` or root title, null when it has none), `storedFormat` (`ethicapp-design/v2`, `ethicapp-v1`, or `unknown` for a value that is not an object or names another `schemaVersion`) and `errors`, at least one.

Errors and warnings are `{ code, path }`: a stable machine code in kebab case, the one the design validation (`ethicapp/backend/helpers/design-validation.js`) or the upgrade gives, and a JSON Pointer (RFC 6901), the empty string for the whole document. They carry no value of the document, so the manifest quotes no text a teacher wrote.

A design document in a v2 package validates against `../design/ethicapp-design-v2.schema.json`, its items against the definition schemas their `definitionSchema` names (`../items/`), and its keys satisfy the key rules of `../design/README.md`. The package assembly validates every design document before writing it, as it validates every other JSON entry.

## Design envelopes

A design is its document, at `designs/<designUuid>/design.json`, plus an envelope. In v2, the document is an `ethicapp-design/v2` document, which holds content only (roadmap decision 12): a v2 design stored as such goes out unchanged, with no field to remove. The envelope, `takeout-design-envelope/v2`, holds the design's UUID, title (the document's root `title`), author, case, language, license, attribution text, tags, `archived`, creation time, lineage as UUIDs and text snapshots, and the path of the document.

`author` is the name the design is attributed to: its creator's name, or, when the creator's account was anonymized, the name forgetting kept in `designs.author_name` (V55, #1353; `getDesignAuthorName` in `ethicapp/backend/helpers/sharing-policy-helper.js`). It replaces the v1 document's `metainfo.author`. It is null when there is no name, and it is never an email: the builder reads no email for it.

`lineage.sourceAuthor` is `designs.source_design_author` unless it holds an email address. A copy of a design whose author had no name recorded that author's email there, and a package never carries another teacher's email. Both name fields reject an `@` in the schema.

`case` is null for a design without a case, and otherwise one of:

- `{ caseUuid, included: true, envelope }` for the teacher's own case, which is in the package;
- `{ caseUuid, included: false, title, attribution, licenseCode }` for another teacher's case. Its files are not in the package: a public case may be `used_with_permission` or `commercial_license`, which do not allow redistributing it. An import reconnects the design when the target installation has a case with that UUID.

The case reference, tags, codes and UUIDs are defined as in v1.

## Case envelopes

The case envelope, `takeout-case-envelope/v1`, is the same in both formats.

A case is its content (the PDF and its rendered representation) plus an envelope. The envelope holds the case's UUID, title, language, license, attribution text, the rights columns of V6 (`rights_status`, `license_notes`, `permission_statement`, `commercial_source`), authors, tags, videos, linked documents, `archived`, creation and update times, lineage and the paths of its files.

**Files.** `files.pdf`, `files.representation` and `files.renderedPages` give the package paths of the case's files, each also an entry of the manifest. The PDF is copied whatever `pdf_path` points to: a case's own upload, a seed asset, or the source's PDF for a copy whose PDF copy failed. `files.pdf` is null only when the file could not be read. A case whose PDF has not been rendered has a null `representation` and no pages.

**Representation.** The package copy of `representation.json` follows `case-document-representation-v1.schema.json`, which reserved `packagePath` and `metadata.export.packageFormat` for this export, and which accepts the manifests the render worker stores (#1309). The builder (#1300) takes the stored manifest and:

- removes what is local to the source installation: `metadata.source.storagePath`, and each image's `url` and `storagePath`. Each image keeps its `packagePath`, the one location the schema then requires;
- removes `metadata.author.email` (see Authors), which the schema makes optional, and a first or last name that is null or blank, which a manifest stored before #1455 may hold and which the schema also makes optional;
- keeps every `packagePath` as the worker wrote it, relative to the case's directory (`source/case.pdf`, `rendered/page-<n>.png`);
- sets `metadata.export` to `{ exportedAt, sourceInstance: <source.baseUrl>, packageFormat }`, where `packageFormat` is the package's `format`: `ethicapp-takeout/v2` in the packages EthicApp writes now, `ethicapp-takeout/v1` in older ones.

The test `a case's representation, as the package copies it, is a valid representation` applies these steps to a manifest shaped as the worker writes it.

**Authors.** Authors are exported by name, in `author_order`, with `primary` (`is_primary`) and `isTeacher`, which is true when the author entry is linked to the account of the teacher who made the package. Author emails are left out:

- an author entry may be a colleague of the teacher, whose email is that colleague's personal data. Once the zip is downloaded, forgetting that colleague in the management console cannot reach it;
- roadmap decision 12 takes emails out of portable documents for this reason (`metainfo.email` leaves the v2 design document);
- an import can link the teacher's own entries to the importing account through `isTeacher`, and needs no email for that.

**Tags** travel by code: `{ taxonomyCode, taxonomyVersion, categoryCode, tagCode }`. An import drops a tag the target installation lacks and lists it in its summary.

**Videos and documents** are the YouTube ids of `ethical_case_videos` and the URL parts of `ethical_case_documents`, in position order, with the database's checks.

**Lineage** gives the cases a copy came from (`original_case_id`, `imported_from_case_id`) as UUIDs, and the text snapshots taken when the copy was made. It is informational: the UUIDs name cases of the source installation.

## Activity documents

An activity document is one activity, for the teacher's records and for research. It is exported and never imported (roadmap decision 10). There are two formats: `ethicapp-activity-export/v2`, which an `ethicapp-takeout/v2` package holds, for the activities of the generic item, response and chat model (epic #1364), and `ethicapp-activity-export/v1`, which an `ethicapp-takeout/v1` package holds, for the activities of the legacy tables. EthicApp writes v2 only: V57 removed the legacy tables and deleted every activity launched before the generic model (#1380), so every activity has a design snapshot and is exported as v2. The v1 schema stays to describe the packages already downloaded.

Both formats leave out participants' emails and devices, the AI services' `raw_payload` and any live call to a service (review decision 6), and both list the same participants: the accounts that joined the activity, were placed in one of its groups, wrote a response or a chat message in it, or that AI service work of it belongs to, except its teacher. They are the accounts whose forgetting expires the package in the management console (`PARTICIPATION_TAKEOUT_OWNERS_SQL`, #1387). Participants are named, with their pseudonym number when they have one, in both formats; the document does not apply the phase's anonymity, which only decides what participants see of each other.

**Local ids.** Fields named `id` or ending in `Id` hold database ids of the source installation (`sessions`, `stages`, `teams`, `users`, and the item, response and chat tables of each format). They relate the parts of the document to each other and mean nothing on another installation. They appear only in activity documents; manifests and envelopes refer to cases and designs by UUID. AI service job, result and decision ids are UUIDs, and so are the design's phase and item keys.

**AI service results.** Each result carries `adapterResult`, the stored `external_service_results.adapter_result`: the outcome the service's adapter recorded after handling the callback, such as the chat messages Polyadic published with their agent names. It is null when the adapter stored none, and the participant erasure redacts it as it redacts the other payloads (V31). `sanitized_payload` is left out: the current code never writes it (callbacks store `raw_payload` and `adapter_result`, `ethicapp/backend/services/external-services.service.js`, `recordCallbackResult`), so it would always be null (#1296, decision taken during wave 1). `raw_payload` stays out, as it may hold unsanitized text.

### ethicapp-activity-export/v2

An `ethicapp-activity-export/v2` document (`ethicapp-activity-export-v2.schema.json`, #1379) holds:

- `session`: as in v1;
- `design`: the UUID of the design the activity was launched from, and the activity's own copy of it: `snapshot`, the `ethicapp-design/v2` document taken at launch, as stored, with its `title` and `schemaVersion`. The runtime reads the snapshot, so it is what the participants saw, whatever the design became after the launch; the design as it is now is in the same package when the teacher owns it. Every activity has a snapshot (V57);
- `participants`: as in v1;
- `phases`: each started phase with its instructions, mode, grouping and clock, as in v1; `designPhaseKey`, the key of the snapshot's phase it ran (the phase of its number); its groups with their members and letters; its `itemInstances`, each an item of the snapshot materialized when the phase started, with its `itemKey`, `position`, `itemType`, `definitionSchema`, `definition` and `revision`; and its `chatRooms`, one per group, closed ones included. A phase restart replaces a phase's instances and closes its rooms (roadmap #1294 decision 2): the replaced instances stay in the document with `superseded: true` and their `supersededAt`, with the responses and messages they had. Each instance carries its `revisions` (#1421): the rows of `item_instance_revisions` (V59), each with its `revision`, `definition`, `correctedAt` and the teacher's `reason`. A text correction (#1418) stores revision 1, the definition the instance was materialized with, dated with its creation, on the instance's first correction, and every later revision with its own time. An instance never corrected has an empty list, and its `definition` is revision 1; a corrected one lists every revision from 1 to its `revision`, the last one its `definition`. A response's `itemRevision` names the revision it answered;
- `restarts` (#1421): every restart of a phase in progress (`phase_restarts`, V59, #1417), in the order they happened, with its `phaseId` and `phaseNumber`, `restartedAt`, the teacher's `reason`, `structuralCorrection` (a structural correction of the phase's items caused it, #1420) and its counts: `supersededInstances`, `closedRooms` and `cancelledJobs`. The restart's transaction wrote the `supersededAt` of the instances it superseded, the `closedAt` of the rooms it closed, the `openedAt` of the rooms it opened and the phase clock's new `startedAt` with the same time as `restartedAt`, which is how a restart is matched to them (epic #1414, wave 2 contract 11);
- `responses`: every `responses` row, each submission an iteration of its own (`iteration` from 1, per item instance and participant; the latest is the participant's answer), with its `responseSchema` (`<itemType>-response/v<n>`, `../items/`), its `body` as stored, the item instance's `itemRevision` it answered, and the participant's group when they answered;
- `chatMessages`: every message of every room, with its `chatRoomId`, the item instance it is about, the message it replies to, its `contentType` (`text/plain` for people, `text/markdown` possible for AI agents, epic decision I) and its author: a participant, the teacher, an AI service's agent with the name it had in the room (#1026), or unknown;
- `aiServices`: the stored, processed results of the session, each with the item instance, response, chat message and room it refers to (V56, #1376), and the mediation decisions with their `mediation-decision/v1` records, their room and item, and `messages`: the chat messages each decision refers to, one entry per message and role (`window`, `intervention`, or `evidence` with the topic id of `record.topicCoverage`), as `external_service_mediation_decision_messages` stores them (epic decision C). The order of a window and any reference that names no message of EthicApp stay in the record;
- `finalization`: as in v1.

The v2 document has no design type: an item instance's `itemType` and `definitionSchema`, and a response's `responseSchema`, say how to read each item and response, so a phase may mix item types. It carries none of v1's `questionId`, the jobs' polymorphic `source`, or the decisions' message id arrays (V46, V47).

Who corrected an item or restarted a phase is not exported (`corrected_by`, `restarted_by`): only the activity's teacher, who makes the package, can do either. The reasons are the teacher's own notes and are exported as entered.

### ethicapp-activity-export/v1

An `ethicapp-activity-export/v1` document is one activity of the legacy tables, as `ethicapp-takeout/v1` packages hold it. EthicApp no longer writes it. It holds:

- `session`: name, description, status by name, creation time, time mode, the AI services switch, `archived` and the current phase;
- `design`: the UUID, type and title of the design the activity was launched from, read from the live design;
- `participants`: name, gender, pseudonym number and whether the account was anonymized. No email and no device;
- `phases`: each started phase with its instructions, mode, grouping and clock (V45), its items (`differential` rows for semantic differential, `actors` rows for ranking) and its groups with their members and letters;
- `responses`: `differential_selection` rows, with their `iteration`, or `actor_selection` rows, which have none;
- `chatMessages`: `differential_chat` rows, per question, or `chat` rows, per phase, with replies, the author (a participant, the teacher, an AI service's agent, or unknown) and the AI service result that published the message;
- `aiServices`: the stored, processed results of the session (`external_service_results` without `pending` ones), each with its `adapterResult`, and the mediation decisions with their `mediation-decision/v1` records. No `raw_payload` and no live call to a service (review decision 6);
- `finalization`: the end time (V41) and a pending finalization (V30), if any.

`design.designType` selects the shape of items, responses and chat messages.

## Differences between v1 and v2

| | `ethicapp-takeout/v1` | `ethicapp-takeout/v2` |
| --- | --- | --- |
| Design document | the stored v1 document, without the fields of the designs row and without another teacher's `metainfo.email`; an empty `metainfo.institution` filled with the installation's name | an `ethicapp-design/v2` document: exactly as stored, or converted from v1 with `upgradeDesignV1ToV2` |
| Designs that do not validate | exported as stored, with their errors | left out, listed with their errors; validity is the v2 shape, which every saved design has |
| Manifest per design | `designValidations`: valid or not against `ethicapp-v1.schema.json`, with `@cfworker/json-schema` errors | `designs`: exported or not, the stored format, the upgrade warnings, and the completeness, with `{ code, path }` errors |
| Design envelope | `takeout-design-envelope/v1`: `title` from `metainfo.title`, may be null; no author | `takeout-design-envelope/v2`: `title` from the root title, a string; `author` by name; `lineage.sourceAuthor` without emails |
| Activity format | implied: `ethicapp-activity-export/v1` | named in `activityFormat`: `ethicapp-activity-export/v2` |
| Case envelope, case files, layout | as described above | the same as v1 |
| `metadata.export.packageFormat` of a case representation | `ethicapp-takeout/v1` | `ethicapp-takeout/v2` |

## What an import accepts

The takeout import (a later epic of roadmap #1294) reads both formats. It dispatches on `manifest.json`'s `format` and refuses any other.

From an `ethicapp-takeout/v1` package it accepts:

- every design document listed in `designValidations`, valid or not, and converts it with `upgradeDesignV1ToV2` before storing it; a document the upgrade cannot convert is listed in the import summary;
- `metainfo` as the document holds it, which the upgrade drops; the author comes from the importing account;
- a design envelope whose `title` is null.

From an `ethicapp-takeout/v2` package it accepts:

- the design documents of exported designs, which it validates again with the target installation's registry: an item type the target does not know, or a definition it refuses, is listed in the import summary. The keys are kept;
- designs listed as left out, which it reports in the summary with their title;
- an `author` that is null.

From both, it accepts case envelopes, case files and representations as `takeout-case-envelope/v1` and `case-document-representation-v1` define them; reconnects each design to its case by `caseUuid`; drops tags the target installation lacks and lists them; imports everything as private; recognizes a case or a design that already exists by its UUID; and ignores activity documents, which are exported and never imported (roadmap decision 10).

For cases (#1463, `ethicapp/backend/services/takeout-import/case-importer.js`), the import keeps the PDF and queues a new render, and ignores the representation and the rendered pages (epic #1460, decision 5). A case whose UUID belongs to another teacher is imported as a copy under a UUID derived from the importing teacher and the package's UUID (a UUID v5), so a later import of the same package by the same teacher finds that copy and reports it as already present. It links an author with `isTeacher` to the importing account through the account's own author entry, named from the account, and gives every other author an address in the reserved `.invalid` domain, because author entries require an email and the package has none. It does not store the lineage UUIDs, which name cases of the source installation, and keeps the lineage text snapshots. A case whose `licenseCode` the target installation lacks is not imported. The import summary (`import-summary.js`) reports each case with a stable outcome and reasons.

For designs (#1464, `ethicapp/backend/services/takeout-import/design-importer.js`), the import converts an `ethicapp-v1` document with `upgradeDesignV1ToV2` and validates every document with the target installation's design validation. A design whose document cannot be converted, or has shape errors, is not imported; its completeness errors do not stop it, and it is stored with the completeness of the document stored, as the editor stores it. A design whose UUID belongs to another teacher is imported as a copy under a UUID derived the same way as a case's. The design's case is `designs.case_id`: an `ethicapp-design/v2` document holds no case reference. An included case is linked to the local case the import created or found for it, if it still exists. A referenced case is linked when the target installation has a case with that UUID that the teacher may pick in the editor: their own or public, and not archived. Otherwise the design is imported without a case, and the summary names the missing case by its title. The import keeps the language, license, attribution, `archived`, creation time and lineage text snapshots, makes the importing teacher the author, does not store the lineage UUIDs, and drops tags the target lacks or does not allow on designs. Enabled AI service ids are kept as they are, and those the target does not register are listed. A design starts at content revision 1, and no design analysis is requested. Designs that a v2 manifest lists as not exported are reported as left out by the source. For designs and cases alike, a lineage author (`lineage.sourceAuthor`) that holds an email address, which a v1 envelope may carry, is stored as null, by the rule of the export's `nameWithoutEmail` (decision "No author emails"); the summary does not report it. The summary lists each design with its outcome, reasons and findings (codes and JSON Pointers only).

## Import codes

The import API (#1465, `ethicapp/backend/controllers/takeout-imports.js`) lets a teacher upload a package with `POST /takeout/imports` and follow it with `GET /takeout/imports/latest`. Everything it can show the teacher is a stable code, listed once in `ethicapp/backend/services/takeout-import/import-codes.js` for the UI to translate (one translation key per code, #1466). A test (`services/takeout-import/__tests__/import-codes.node-test.mjs`) scans the takeout import modules, the upload middleware and the import routes, and fails when they hold an upper-case code that is not listed or build one at run time.

Route refusals (`IMPORT_ROUTE_ERROR_CODES`), answered as `{ error, code }`:

| Code | Status | When |
| --- | --- | --- |
| `NOT_AUTHENTICATED` | 401 | No session. |
| `FORBIDDEN` | 403 | The session is not a teacher's. |
| `IMPERSONATION_NOT_ALLOWED` | 403 | An administrator impersonating a teacher uploads a package; nothing is stored. |
| `PACKAGE_REQUIRED` | 400 | The request carries no file. |
| `INVALID_FILE_TYPE` | 400 | The file is not named `.zip`, or its type is not a zip's. |
| `UNEXPECTED_FILE_FIELD` | 400 | A file in another field than `package`, or a second file. |
| `INVALID_UPLOAD` | 400 | A malformed multipart body, or too many fields. |
| `PACKAGE_TOO_LARGE` | 413 | The file is over `ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES`; the body carries `maxBytes`. |
| `IMPORT_IN_PROGRESS` | 409 | The teacher has an import in progress; the body carries it as `import`, and the upload is deleted. |
| `INTERNAL_ERROR` | 500 | The server could not store or read the import. |

The same-origin check of every teacher write answers `CROSS_ORIGIN_REQUEST` to a request another site sends. A page of the installation never receives it, so it is not in the list.

The `errorCode` of a failed import (`IMPORT_FAILURE_CODES`), with `errorEntryPath` when the failure belongs to one package entry:

- the processor's (`IMPORT_PROCESSOR_ERROR_CODES`): `INVALID_REQUEST`, `IMPORT_TIMED_OUT` (still in progress 24 hours after the upload), `PACKAGE_MISSING`, `STORAGE_ERROR` (a file system or other system error; the system's own code, such as `ENOSPC`, goes to the log only) and `IMPORT_FAILED` (any other failure, including an error whose code is not listed; its own code goes to the log only);
- the pipeline's (`IMPORT_PIPELINE_ERROR_CODES`): `TEACHER_ACCOUNT_UNAVAILABLE` (the account was deleted or anonymized during the import) and `IMPORT_CANCELLED` (the import was deleted while it ran);
- the package reader's (`PACKAGE_READ_ERROR_CODES`, `package-errors.js`): `PACKAGE_NOT_READABLE`, `PACKAGE_TOO_LARGE`, `INVALID_ZIP`, `TOO_MANY_ENTRIES`, `ENTRY_TOO_LARGE`, `UNCOMPRESSED_SIZE_TOO_LARGE`, `COMPRESSION_RATIO_TOO_HIGH`, `INVALID_ENTRY_PATH`, `DUPLICATE_ENTRY`, `MANIFEST_MISSING`, `INVALID_MANIFEST`, `UNSUPPORTED_FORMAT`, `ENTRY_NOT_IN_MANIFEST`, `ENTRY_MISSING_FROM_PACKAGE`, `ENTRY_SIZE_MISMATCH`, `ENTRY_CHECKSUM_MISMATCH`, `INFLATED_SIZE_MISMATCH`, `CORRUPT_ENTRY`, `INVALID_JSON`, `INVALID_CASE_ENVELOPE`, `INVALID_DESIGN_ENVELOPE`, `INVALID_DESIGN_DOCUMENT`, `INCONSISTENT_PACKAGE`.

The processor stores no other code: anything else becomes `IMPORT_FAILED`.

Item outcomes and reasons of the summary (`takeout-import-summary/v1`, `import-summary.js`), in kebab case:

- outcomes (`ITEM_OUTCOME_CODES`): `imported`, `imported-as-copy`, `already-present` and `failed` for cases and designs; `left-out` for designs only; `not-imported` for the package's activities, which an import never imports;
- case and design reasons (`ITEM_REASON_CODES`): `pdf-missing` (cases), `case-missing`, `upgrade-warnings`, `incomplete`, `services-unregistered` (designs), `tags-dropped`, `language-unknown`, `source-license-unknown`; failures: `upgrade-failed`, `document-invalid` (designs), `license-unknown`, `uuid-conflict`, `pdf-write-failed` (cases), `write-failed`; left out: `not-exported` (designs);
- dropped tag reasons, also in `ITEM_REASON_CODES`: `tag-unknown`, `tag-not-usable`.

The summary's `outcomeCounts` counts the entries by outcome, every outcome present: `cases` and `designs` by their outcomes, and `activities` as `{ "not-imported": counts.activities }`. A design's `upgradeWarnings`, `completenessErrors` and `documentErrors` hold the design validation's and the upgrade's own finding codes with JSON Pointers, as the editor and the export report them; they are details of a reason, not part of these lists.

## Round trips

A package exported from one installation and imported into another gives back the teacher's cases and designs with every field, related row and PDF, apart from the differences below. The round-trip suite (`ethicapp/backend/services/takeout-import/__tests__/takeout-round-trip.integration-test.mjs`, #1467) compares both databases column by column and spells out each difference in its expected views; a new column of `ethical_cases` or `designs` shows up there as a difference until it travels or is added to this list.

Cases:

- `case_uuid` is kept when no case of the target has it, and a case whose UUID belongs to another teacher is a copy under a UUID derived from the importing teacher and the package's UUID. `id` is new.
- `creator` is the importing teacher, and `visibility` is `private`.
- `pdf_path` is `/uploads/cases/<new id>/case.pdf`, a file with the same bytes as the source's PDF. The representation and rendered pages are not imported: the case has one `pending` render job (`metadata.reason` `takeout_import`) with the PDF's SHA-256 and size, whatever state the source's job was in, and nothing else in its directory.
- `original_case_id` and `imported_from_case_id` are null: the lineage UUIDs name cases of the source. The lineage text snapshots (`source_case_title`, `source_case_author`, `source_case_license_code`) are kept, except a lineage author that holds an email address, which is stored as null.
- Authors keep their names, order and primary flag. The author linked to the exporting teacher's account becomes the importing teacher's own author entry, named and addressed from the importing account. Every other author is a new entry with an address of the form `takeout-author-<id>@imported.invalid` and no account link, also one that was linked to another account of the source. The legacy author columns of the case row follow the primary author's entry, so `author_email` is one of those two addresses.
- Tags travel by taxonomy, category and tag code, whatever the taxonomy's version, and a tag the target lacks or does not allow on cases is dropped and listed in the summary. `assigned_by` is the importing teacher.
- `created_at` and `updated_at` are kept to the millisecond, the precision of the envelope's ISO 8601 times. The export reads them as instants in the database session's time zone, so the Node process's time zone does not shift them.
- Title, language, license, attribution, rights, `archived`, videos and documents are kept as they are. `is_editable_copy` takes its default, and the related rows are dated by the import.

Designs:

- `design_uuid` and `id` follow the rule of cases. `creator` is the importing teacher, `visibility` is `private` and `public` false, `author_name` is null (the author is the importing teacher), and `content_revision` is 1.
- `case_id` is the local case of an included case (the copy, when the case was copied). A referenced case is linked when the target has a case with its UUID that the teacher may pick in the editor (their own or public, and not archived); otherwise the design has no case and the summary names the missing case.
- `original_design_id` and `imported_from_design_id` are null; the lineage text snapshots are kept, as for cases.
- The document is the package's: a design stored as `ethicapp-design/v2` comes back unchanged, keys included; a design the source stored as v1 comes back as the package's converted document, whose keys are new in each package. `complete` and `completeness_errors` are computed again on the target, and match the source's when both installations have the same item type registry. Enabled AI service ids are kept, and those the target does not register are listed.
- `created_at` is kept to the millisecond, or is the time of the import when the envelope has none (a v1 envelope may not).
- A design the export left out is listed as `left-out` and nothing is written for it.

Nothing else differs, and an import of the same package by the same teacher writes nothing: every case and design is `already-present`. No author's email travels in the package, and analyses, which the package does not carry, are not imported.

## The v1 format

What follows describes `ethicapp-takeout/v1` packages, which EthicApp no longer writes.

### Manifest v1

`manifest.json` of an `ethicapp-takeout/v1` package holds:

- `format`, always `ethicapp-takeout/v1`. A reader that does not know the format refuses the package;
- `generatedAt`;
- `source.baseUrl`, the public base URL of the installation that made the package;
- `teacher.name`, the teacher's name, with no email and no account id;
- `entries`, described above;
- `designValidations`, one result per design document. The export never blocks on a design that does not validate (review decision 2). The document goes out as stored, minus the fields that come from the designs row (listed below), and its result records whether it validates against `ethicapp-v1.schema.json` and, if it does not, its errors. Each error has the output unit shape of `@cfworker/json-schema` (`instanceLocation`, `keyword`, `keywordLocation`, `error`). Builders should keep the leaf errors and drop the wrappers that `oneOf` and `allOf` add (`A subschema had errors.`), as the schema tests do when they report failures.

The editor used to save the design as the designs API lists it, with fields of the designs row and its joins merged in, so stored documents may hold them. The package's design document drops every one of them that `ethicapp-v1.schema.json` does not define: `id`, `uuid`, `caseId`, `tags`, `languageCode`, `visibility`, `archived`, `licenseCode`, `attributionText`, `originalDesignId`, `importedFromDesignId`, `sourceDesignTitle`, `sourceDesignAuthor`, `sourceDesignLicenseCode`, `isEditableCopy`, `associatedCase`, `createdAt` and `usesAiServices` (`ROW_DERIVED_DESIGN_FIELDS` in `ethicapp/backend/helpers/design-document.js`). The row is their source of truth, and the envelope carries what the package needs of it. `associatedCase` holds the case author's email, which a package never carries (decision "No author emails"). The fields the schema defines, `public`, `locked`, `userOwned` and `metainfo`, stay as stored, so that validation results do not change.

A design document keeps the rest of its `metainfo` as stored, except `metainfo.email`: it stays only when it is the teacher's own address, compared case-insensitively after trimming, and any other address is dropped (#1342). A copy of another teacher's design imported before that change holds the source author's address there, and a downloaded package is out of reach of the management console's erasure (decision "No author emails"). The schema makes `metainfo.email` optional, so dropping it does not change the validation result.

### Design envelopes v1

In v1, a design is its v1 document, at `designs/<designUuid>/design.json`, plus an envelope with its UUID, title (the document's `metainfo.title`), case, language, license, attribution text, tags, `archived`, creation time, lineage as UUIDs and text snapshots, and the path of the document.

`case` is null for a design without a case, and otherwise one of:

- `{ caseUuid, included: true, envelope }` for the teacher's own case, which is in the package;
- `{ caseUuid, included: false, title, attribution, licenseCode }` for another teacher's case. Its files are not in the package: a public case may be `used_with_permission` or `commercial_license`, which do not allow redistributing it. An import reconnects the design when the target installation has a case with that UUID.

## Versions

Each document names its schema in `schemaVersion`, and the package names its format in `manifest.json`'s `format`. A breaking change, such as removing or renaming a field, changing a type or making a field required, makes a new schema version next to the old one, and a package that uses it has a new format: v2 replaced the design document, the design envelope and the manifest's design results, so it is `ethicapp-takeout/v2`. Adding an optional field keeps the version, as `ethicapp-v1.schema.json` did with `durationMinutes` (#1107). Every object in these schemas is closed (`additionalProperties: false`), so a release with the older schema rejects a document that carries the new field. `ethicapp-takeout/v2` was first released with the cutover release of roadmap #1294 (v2026.12.22), which also brought its activity format, `ethicapp-activity-export/v2` (#1379), and the removal of the legacy tables (#1380), so every activity document of a v2 package is v2.

Changes within a version are minor revisions of that schema: they add optional properties only, so every document an earlier revision described stays valid.

- `ethicapp-activity-export/v2`, #1421 (epic #1414): the optional `revisions` of each item instance and the optional `restarts` of the activity. The takeout writes both, as empty lists when there is nothing to list. A document without them was written before this revision.

## Tests

`npm run test:schemas` (repository root) runs the canonical schema tests, these among them:

- `__tests__/takeout-schemas.node-test.mjs` covers v1. It compiles each schema with `@cfworker/json-schema`, validates every example, rejects invalid documents for each schema, checks that the examples form one consistent package, validates the example's mediation decision records against `../ai-additions/mediation-decision.v1.schema.json`, and checks the package copy of a case representation described above;
- `__tests__/activity-export-v2.node-test.mjs` covers `ethicapp-activity-export/v2`. It checks that a corrected instance lists every revision from 1, the last one its definition, each valid against the instance's definition schema, and that a restart matches the instances it superseded, the rooms it closed and opened and the phase clock by time; it rejects a revision or a restart that names who made it, and accepts a document written before #1421, without either. It validates the example, whose snapshot must validate against `../design/ethicapp-design-v2.schema.json`, whose item instance definitions and response bodies must validate against their item schemas and whose mediation decision records must validate against `../ai-additions/mediation-decision.v1.schema.json`, checks that every id the example names (item instances, responses, messages, rooms, replies, decision messages and their topics) resolves, that the shared parts are v1's, and rejects invalid documents: an email, a v1 shape, a design without its snapshot, a superseded flag that disagrees with its time, a zero iteration, an evidence link without its topic, a v1 `questionId` or message id array;
- `__tests__/takeout-schemas-v2.node-test.mjs` covers what v2 adds. It validates the v2 examples, rejects invalid manifests and envelopes (a completeness that disagrees with its errors, warnings on a design stored as v2, a design left out with a document, a warning that carries a value, an author email), checks that v2 keeps the entries, case reference, tags and lineage of v1, that its manifest names the v2 activity format only, that a v1 design document fails the design v2 schema, and that the v2 examples form one consistent package.
