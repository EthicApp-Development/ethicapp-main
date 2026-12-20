# Takeout Package Schemas

A takeout package holds everything a teacher owns in EthicApp: their cases with their files, their designs and their activities (epic #1296, roadmap #1294 decisions 10 and 12). It is a zip in the format `ethicapp-takeout/v1`. This directory defines its documents:

| Schema | `schemaVersion` | Document |
| --- | --- | --- |
| `takeout-manifest-v1.schema.json` | `takeout-manifest/v1` | `manifest.json`, at the root of the zip |
| `takeout-case-envelope-v1.schema.json` | `takeout-case-envelope/v1` | the envelope of each case |
| `takeout-design-envelope-v1.schema.json` | `takeout-design-envelope/v1` | the envelope of each design |
| `ethicapp-activity-export-v1.schema.json` | `ethicapp-activity-export/v1` | one document per activity |

The design documents themselves follow `../ethicapp-v1.schema.json`, and the rendered representation of each case follows `../case-document-representation-v1.schema.json`. `examples/` holds one directory per schema; together, the examples describe one package.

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

The second column is the entry's `kind` in the manifest and the third its media type. The manifest schema ties each kind to its path pattern and media type.

- `<caseUuid>` is `ethical_cases.case_uuid`, and `<designUuid>` is `designs.design_uuid` (#1297).
- `<n>` in `rendered/page-<n>.png` is the page number, from 1, as the PDF render worker names the files.
- `<n>` in `activities/<n>/` is the activity's position in the package, from 1. Activities have no UUID, and their database id stays out of the path.
- `manifest.json` lists every other entry of the zip once, in `entries`. It does not list itself. An entry may carry its `byteCount` and `sha256`.

## Package contents

The package carries every case and every design whose `creator` is the teacher, archived ones included, and every activity whose session the teacher created. A design that uses another teacher's case carries a reference to that case and none of its files (#1296, review decision 1).

Left out of the package: visibility (roadmap decision 12; an import makes everything private), case and design analyses, cases and designs of other teachers beyond the reference above, participants' emails and devices, and the AI services' `raw_payload` (review decision 6).

## Manifest

`manifest.json` holds:

- `format`, always `ethicapp-takeout/v1`. A reader that does not know the format refuses the package;
- `generatedAt`;
- `source.baseUrl`, the public base URL of the installation that made the package;
- `teacher.name`, the teacher's name, with no email and no account id;
- `entries`, described above;
- `designValidations`, one result per design document. The export never blocks on a design that does not validate (review decision 2). The document goes out as stored, minus the fields that come from the designs row (listed below), and its result records whether it validates against `ethicapp-v1.schema.json` and, if it does not, its errors. Each error has the output unit shape of `@cfworker/json-schema` (`instanceLocation`, `keyword`, `keywordLocation`, `error`). Builders should keep the leaf errors and drop the wrappers that `oneOf` and `allOf` add (`A subschema had errors.`), as the schema tests do when they report failures.

The editor used to save the design as the designs API lists it, with fields of the designs row and its joins merged in, so stored documents may hold them. The package's design document drops every one of them that `ethicapp-v1.schema.json` does not define: `id`, `uuid`, `caseId`, `tags`, `languageCode`, `visibility`, `archived`, `licenseCode`, `attributionText`, `originalDesignId`, `importedFromDesignId`, `sourceDesignTitle`, `sourceDesignAuthor`, `sourceDesignLicenseCode`, `isEditableCopy`, `associatedCase`, `createdAt` and `usesAiServices` (`ROW_DERIVED_DESIGN_FIELDS` in `ethicapp/backend/helpers/design-document.js`). The row is their source of truth, and the envelope carries what the package needs of it. `associatedCase` holds the case author's email, which a package never carries (decision "No author emails"). The fields the schema defines, `public`, `locked`, `userOwned` and `metainfo`, stay as stored, so that validation results do not change.

A design document keeps the rest of its `metainfo` as stored, except `metainfo.email`: it stays only when it is the teacher's own address, compared case-insensitively after trimming, and any other address is dropped (#1342). A copy of another teacher's design imported before that change holds the source author's address there, and a downloaded package is out of reach of the management console's erasure (decision "No author emails"). The schema makes `metainfo.email` optional, so dropping it does not change the validation result.

## Case envelopes

A case is its content (the PDF and its rendered representation) plus an envelope. The envelope holds the case's UUID, title, language, license, attribution text, the rights columns of V6 (`rights_status`, `license_notes`, `permission_statement`, `commercial_source`), authors, tags, videos, linked documents, `archived`, creation and update times, lineage and the paths of its files.

**Files.** `files.pdf`, `files.representation` and `files.renderedPages` give the package paths of the case's files, each also an entry of the manifest. The PDF is copied whatever `pdf_path` points to: a case's own upload, a seed asset, or the source's PDF for a copy whose PDF copy failed. `files.pdf` is null only when the file could not be read. A case whose PDF has not been rendered has a null `representation` and no pages.

**Representation.** The package copy of `representation.json` follows `case-document-representation-v1.schema.json`, which reserved `packagePath` and `metadata.export.packageFormat` for this export, and which accepts the manifests the render worker stores (#1309). The builder (#1300) takes the stored manifest and:

- removes what is local to the source installation: `metadata.source.storagePath`, and each image's `url` and `storagePath`. Each image keeps its `packagePath`, the one location the schema then requires;
- removes `metadata.author.email` (see Authors), which the schema makes optional;
- keeps every `packagePath` as the worker wrote it, relative to the case's directory (`source/case.pdf`, `rendered/page-<n>.png`);
- sets `metadata.export` to `{ exportedAt, sourceInstance: <source.baseUrl>, packageFormat: "ethicapp-takeout/v1" }`.

The test `a case's representation, as the package copies it, is a valid representation` applies these steps to a manifest shaped as the worker writes it.

**Authors.** Authors are exported by name, in `author_order`, with `primary` (`is_primary`) and `isTeacher`, which is true when the author entry is linked to the account of the teacher who made the package. Author emails are left out:

- an author entry may be a colleague of the teacher, whose email is that colleague's personal data. Once the zip is downloaded, forgetting that colleague in the management console cannot reach it;
- roadmap decision 12 takes emails out of portable documents for this reason (`metainfo.email` leaves the v2 design document);
- an import can link the teacher's own entries to the importing account through `isTeacher`, and needs no email for that.

**Tags** travel by code: `{ taxonomyCode, taxonomyVersion, categoryCode, tagCode }`. An import drops a tag the target installation lacks and lists it in its summary.

**Videos and documents** are the YouTube ids of `ethical_case_videos` and the URL parts of `ethical_case_documents`, in position order, with the database's checks.

**Lineage** gives the cases a copy came from (`original_case_id`, `imported_from_case_id`) as UUIDs, and the text snapshots taken when the copy was made. It is informational: the UUIDs name cases of the source installation.

## Design envelopes

A design is its v1 document, at `designs/<designUuid>/design.json`, plus an envelope with its UUID, title (the document's `metainfo.title`), case, language, license, attribution text, tags, `archived`, creation time, lineage as UUIDs and text snapshots, and the path of the document.

`case` is null for a design without a case, and otherwise one of:

- `{ caseUuid, included: true, envelope }` for the teacher's own case, which is in the package;
- `{ caseUuid, included: false, title, attribution, licenseCode }` for another teacher's case. Its files are not in the package: a public case may be `used_with_permission` or `commercial_license`, which do not allow redistributing it. An import reconnects the design when the target installation has a case with that UUID.

## Activity documents

An activity document, `ethicapp-activity-export/v1`, is one activity of the current data model, for the teacher's records and for research. It is exported and never imported (roadmap decision 10). It holds:

- `session`: name, description, status by name, creation time, time mode, the AI services switch, `archived` and the current phase;
- `design`: the UUID, type and title of the design the activity was launched from. The activity keeps no copy of the design, which may have changed since the launch;
- `participants`: name, gender, pseudonym number and whether the account was anonymized. No email and no device;
- `phases`: each started phase with its instructions, mode, grouping and clock (V45), its items (`differential` rows for semantic differential, `actors` rows for ranking) and its groups with their members and letters;
- `responses`: `differential_selection` rows, with their `iteration`, or `actor_selection` rows, which have none;
- `chatMessages`: `differential_chat` rows, per question, or `chat` rows, per phase, with replies, the author (a participant, the teacher, an AI service's agent, or unknown) and the AI service result that published the message;
- `aiServices`: the stored, processed results of the session (`external_service_results` without `pending` ones), each with its `adapterResult`, and the mediation decisions with their `mediation-decision/v1` records. No `raw_payload` and no live call to a service (review decision 6);
- `finalization`: the end time (V41) and a pending finalization (V30), if any.

`design.designType` selects the shape of items, responses and chat messages.

**Local ids.** Fields named `id` or ending in `Id` hold database ids of the source installation (`sessions`, `stages`, `teams`, `users`, `differential`, `actors`, the response and chat tables). They relate the parts of the document to each other and mean nothing on another installation. They appear only in activity documents; manifests and envelopes refer to cases and designs by UUID. AI service job, result and decision ids are UUIDs.

**AI service results.** Each result carries `adapterResult`, the stored `external_service_results.adapter_result`: the outcome the service's adapter recorded after handling the callback, such as the chat messages Polyadic published with their agent names. It is null when the adapter stored none, and the participant erasure redacts it as it redacts the other payloads (V31). `sanitized_payload` is left out: the current code never writes it (callbacks store `raw_payload` and `adapter_result`, `ethicapp/backend/services/external-services.service.js`, `recordCallbackResult`), so it would always be null (#1296, decision taken during wave 1). `raw_payload` stays out, as it may hold unsanitized text.

## Versions

Each document names its schema in `schemaVersion`, and the package names its format in `manifest.json`'s `format`. A breaking change, such as removing or renaming a field, changing a type or making a field required, makes a v2 schema next to v1, and a package that uses it is `ethicapp-takeout/v2`. Adding an optional field keeps v1, as `ethicapp-v1.schema.json` did with `durationMinutes` (#1107). Every object in these schemas is closed (`additionalProperties: false`), so a release with the older schema rejects a document that carries the new field.

## Tests

`npm run test:schemas` (repository root) runs `__tests__/takeout-schemas.node-test.mjs` with the other canonical schema tests. It compiles each schema with `@cfworker/json-schema`, validates every example, rejects invalid documents for each schema, checks that the examples form one consistent package, validates the example's mediation decision records against `../ai-additions/mediation-decision.v1.schema.json`, and checks the package copy of a case representation described above.
