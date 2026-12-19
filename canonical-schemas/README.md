# EthicApp Canonical Schemas

This directory currently contains JSON Schemas for portable EthicApp objects.

- `ethicapp-v1.schema.json`: legacy activity design schema.
- `case-document-representation-v1.schema.json`: canonical representation of an ethical case document as metadata, source-format metadata, text content, and an ordered rendered-image sequence.
- `rich-text/`: how teacher-written texts (phase instructions and semantic differential questions) are interpreted. It holds the content types, the CommonMark subset, the normalized tree renderers produce, and shared conformance fixtures. See [`rich-text/README.md`](rich-text/README.md).
- `events/`: domain-event envelope and per-event payload contracts for one-way notifications between services over the application Redis. See [`events/README.md`](events/README.md).
- `ai-additions-connection/url-cases.json`: boundary cases of the AI Additions connection URL rule (#834), each with its expected outcome and a reason. ethicapp (`isValidAiAdditionsUrl`) and the management console (`normalizeConnectionUrl`) both run every case. The console image cannot see this directory, so the console keeps a byte-identical copy in `management-console/backend/services/__tests__/fixtures/`, and a console test fails when the copies differ.
- `ai-additions/`: verbatim copies of contracts that ethicapp-ai-additions owns: `student-result/v1`, the document an AI service publishes to show a result to a student (#1130), `argument-evaluation/v1`, the Argumentation Tutor's evaluation with the coders' Toulmin rubric (#1214), and `mediation-decision/v1`, one decision of Polyadic's Validator in a `contentCoverage` room, with the room's topic coverage when the room tracks it, which EthicApp stores and exports (#1222, #1233). They change only to match the source; see [`ai-additions/README.md`](ai-additions/README.md).
- `takeout/`: the documents of an `ethicapp-takeout/v1` package, a teacher's cases, designs and activities in one zip (#1298, epic #1296): the manifest, the case and design envelopes, and the activity document. See [`takeout/README.md`](takeout/README.md).
- `tag-taxonomy-v1.schema.json`: portable controlled taxonomy for semantic tags used by ethical cases and activity designs, including domain-specific translations outside UI locale catalogs.

## Tests

`npm run test:schemas` (repository root) validates documents against these schemas. `__tests__/ethicapp-v1.schema.node-test.mjs` checks every canonical seed design in `database/seeds/canonical-activities/manifest.json`, plus the external service `configurations` rules, the text content types and the phase duration. `__tests__/rich-text.node-test.mjs` checks that the rich text fixtures are well formed and normalized, and that their trees match `rich-text/rich-text-tree-v2.schema.json`. `__tests__/student-result-v1.schema.node-test.mjs` checks the examples of the `student-result/v1` copy against it, along with documents it must reject and the unknown section kinds it must accept. `__tests__/argument-evaluation-v1.schema.node-test.mjs` and `__tests__/mediation-decision-v1.schema.node-test.mjs` do the same for the other two copies. `__tests__/case-document-representation-v1.schema.node-test.mjs` checks the case representation rules described below. `takeout/__tests__/takeout-schemas.node-test.mjs` validates the takeout examples and rejects invalid documents. Run them whenever a schema, a seed or a fixture changes.

## Design Notes

- **External service configurations (#729).** `phases[].externalServices.configurations` maps each external service manifest id to that phase's settings: an object whose keys are capability descriptor field keys and whose values are scalars (string, number, boolean or null). A configuration for a service that is not in `enabledServiceIds` is kept but ignored, so turning a service off and on keeps the teacher's values. Designs with only `enabledServiceIds`, or without `externalServices`, stay valid.
- **Text content types (#762).** `phases[].instructionsContentType` and `phases[].questions[].q_text_content_type` are `text/plain` or `text/markdown`. A missing value means `text/plain`, so every existing design keeps rendering its text as written. See [`rich-text/README.md`](rich-text/README.md).
- **`grouping_algorithm`** is `"random"` for grouped phases and `null` where the editor does not group, such as individual phases.
- **Phase duration (#1107).** `phases[].durationMinutes` is how long a phase is planned to last, in whole minutes from 1 to 180. A phase without it has no clock. The key is left out rather than stored as `null` or `0`, so every existing design stays valid and untimed.
- **Case document representations (#1309).** Each rendered image names at least one location (`url`, `packagePath` or `dataUri`) and may name several, and each source asset at least one of `externalUrl`, `packagePath`, `storagePath` or `dataUri`. The PDF render worker writes `url`, `packagePath` and `storagePath` for every page. `metadata.author.email` is optional, so a copy of a manifest can leave out the author's email. `__tests__/case-document-representation-v1.schema.node-test.mjs` validates a manifest shaped as the worker writes it.

## Tag Taxonomy Notes

`tag-taxonomy-v1.schema.json` is meant for curated or AI-assisted taxonomy generation before loading tags into the database. It keeps tag labels, descriptions, and localized search keywords in the taxonomy payload itself, avoiding pollution of frontend UI translation files.

The scope rule is intentional: any category or tag usable for ethical cases must also be usable for designs, because design tags are a superset of case tags. Design-only tags are allowed for pedagogical, interaction, assessment, or participation concepts that do not describe case content directly.
