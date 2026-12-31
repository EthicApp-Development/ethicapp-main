# Item Type Schemas

Each item of an `ethicapp-design/v2` document (`../design/`) names its type and the schema of its definition. This directory holds those schemas, one directory per item type (epic #1321, roadmap #1294):

| Schema id | File | Document |
| --- | --- | --- |
| `semantic-differential/v1` | `semantic-differential/definition-v1.schema.json` | the definition of a semantic-differential item |
| `semantic-differential-response/v1` | `semantic-differential/response-v1.schema.json` | a participant's response to it |
| `rankable-list/v1` | `rankable-list/definition-v1.schema.json` | the definition of a rankable-list item |

A design item's `definitionSchema` is `<type>/v<n>`, and the file is `<type>/definition-v<n>.schema.json`. Each schema's `$id` is `https://schemas.ethicapp.local/items/<type>/<kind>-v<n>.schema.json`. The rankable-list response schema comes with the rankable list epic.

The item type registry (`ethicapp/backend/services/item-types/`, #1323) loads these schemas and validates definitions and responses with them. The schemas check shape: every object is closed (`additionalProperties: false`), texts may be empty and numbers may be incomplete. Whether a definition is complete is a registry rule (decision B), so an unfinished item can be saved and is reported as incomplete.

A missing `q_text_content_type` means `text/plain`, and the enum is the one of `../ethicapp-v1.schema.json` (#762).

## semantic-differential/v1

A question, two poles, a scale of points and the justification settings. The fields are those of a v1 question and its `ans_format`, flattened into one object, so the upgrade from v1 is a mapping:

| Field | Type | v1 source |
| --- | --- | --- |
| `q_text` | string, may be empty | `q_text` |
| `q_text_content_type` | `text/plain` or `text/markdown`, optional | `q_text_content_type` |
| `l_pole`, `r_pole` | string, may be empty | `ans_format.l_pole`, `ans_format.r_pole` |
| `points` | integer >= 0 | `ans_format.values` |
| `just_required` | boolean | `ans_format.just_required` |
| `justification_minimum_length_required` | boolean | `ans_format.justification_minimum_length_required` |
| `min_just_length` | integer >= 0 | `ans_format.min_just_length` |

Every field is required except `q_text_content_type`. `values` becomes `points`: the scale runs from 1, the left pole, to `points`, the right pole.

Completeness rules for the registry, from the conditional rules of v1 (`ans_format`) and the editor's checks:

- `q_text`, `l_pole` and `r_pole` are not empty;
- `points` is at least 2;
- when `just_required` is false, `justification_minimum_length_required` is false and `min_just_length` is 0;
- when `justification_minimum_length_required` is true, `just_required` is true and `min_just_length` is at least 5.

A phase may hold at most three semantic-differential items. The limit is a rule of the design around the items, reported at the phase (see "Items per phase" below).

### Response

`semantic-differential-response/v1` holds `value`, the point picked (an integer from 1), and an optional plain-text `justification`. Both depend on the definition, and the registry checks them against it: `value` is at most `points`, and the justification is present and long enough when the definition says so.

The registry counts the minimum length in words: the justification is trimmed and split on whitespace, as the v1 route counted it, and one that is empty once trimmed counts as none. The minimum is `min_just_length` when `justification_minimum_length_required` is true and none otherwise (the v1 route applied `min_just_length` whatever the flag said). It applies to any justification given, required or not.

## The registry's runtime

Epic #1364 (#1366) adds what the runtime needs to the registry, in `ethicapp/backend/services/item-types/`. Each function exists on a registry built with `createItemTypeRegistry()` and as a module export that uses the default registry. Only available types have a runtime: the rankable list has no response schema yet, and every function below refuses it as `unavailable-type`.

| Function | Returns |
| --- | --- |
| `materializeItem(item)` | `{ itemKey, itemType, definitionSchema, definition }` for an item of a v2 design snapshot, with a copy of its definition. It throws an `ItemTypeRuntimeError` (`code`, `errors`) for an item that is not an object, an unknown or unavailable type, another definition schema, a definition that does not match it, or a key that is not a key. Completeness is launch's check and is not repeated. |
| `validateResponse({ itemType, definition, responseSchema, body })` | `{ ok, errors, responseSchema, response }`. `responseSchema` is optional and must be the type's when given. The body is validated against the response schema first, then against the definition's rules. When `ok`, `response` is the body to store (the justification trimmed, or left out when empty) and `responseSchema` the id to store with it. |
| `responseStatistics({ itemType, definition, responses })` | The statistics of one item's current responses (one body per participant). For a semantic differential: `count`, `completeCount` (with a justification where one is required, the count `GET /phases/:id/stats` reports), `distribution` (one `{ value, count }` per point), and `mean`, `standardDeviation` and `coefficientOfVariation`, null without responses. |
| `reportColumns(itemType)`, `reportRow({ itemType, definition, body })` | The item's columns of the responses report, in order, and one response's values for them. For a semantic differential: `question_text` (plain text), `left_pole`, `right_pole`, `max_scale_range`, `selected_value` and `comment`, the columns of the current responses CSV that come from the question and the answer. |

Response errors are `{ code, path, ...details }` with stable codes (`RESPONSE_ERROR_CODES` in `item-type-errors.js`), and `path` names the argument the value came in, such as `body.value`. `unknown-type`, `unavailable-type`, `response-schema-mismatch` and `invalid-definition` come from the item instance or the caller. The participant's mistakes are `schema-violation` (with the JSON Schema `keyword`; its English `message` is for logs only), `value-out-of-scale` (with `minimum` and `maximum`), `justification-required` and `justification-too-short` (with `minimum`, in words).

## rankable-list/v1

An optional prompt and the elements participants put in order. Converted v1 ranking designs hold these items, and the registry marks the type as not available to the editor or to launch until the rankable list epic (decision D).

| Field | Type | v1 source |
| --- | --- | --- |
| `q_text` | string, optional, may be empty | the ranking phase's `q_text` |
| `q_text_content_type` | `text/plain` or `text/markdown`, optional | none; a missing value means `text/plain` |
| `elements[]` | array, required | the ranking phase's `roles` |
| `elements[].key` | lower-case UUID v4 | generated by the upgrade |
| `elements[].name` | string, may be empty | `name` |
| `elements[].just_required` | boolean | `type` is not null |
| `elements[].justify_order` | boolean | `type` is `"order"` |
| `elements[].min_just_length` | integer >= 0 | `wc` |

Every element field is required. The v1 mapping follows what the v1 runtime read (`rankingItems` in `ethicapp/backend/helpers/phase-items-helper.js`, removed by #1371); v1's `justification_required` and `justification_minimum_length_required` are ignored there, so they have no v2 field.

Rules for the registry: element keys are unique within the item, and completeness asks for at least two elements, non-empty names, and `justify_order` only where `just_required` is true.

A phase may hold at most one rankable-list item.

## Items per phase

Each registry entry declares `maxItemsPerPhase`, the most items of its type one phase may hold (epic #1364, decision J, #1397), and the registry refuses an entry without one. The entries read the limits from `ethicapp/common/modules/item-type-limits.js`, which the design editor (`ethicapp/teacher-app/src/designs/model/itemOperations.js`) also reads to stop offering a type once a phase holds its limit:

| Type | Items per phase |
| --- | --- |
| `semantic-differential` | 3 |
| `rankable-list` | 1 |

A phase may mix types. A phase over a limit leaves the design incomplete (`too-many-items-of-type`, `../design/README.md`, "Shape and completeness"); the item schemas do not check it.

## Adding a response schema

A new response schema, for a new item type or a new version, also needs:

- its examples under `<type>/examples/response-v<n>/` and the cases of `__tests__/item-schemas.node-test.mjs`;
- its free-text fields listed in `RESPONSE_TEXT_FIELDS` of `management-console/backend/helpers/activity-text-redaction.js`, which the anonymization and the forgetting of a participant replace with the placeholder. `activity-text-redaction.node-test.mjs` fails when a response schema of this directory is missing from that list, but it reads this directory, which the `management-console` image build does not copy, so the Docker test stage skips it and the repository has no CI: run `cd management-console/backend && npm test` on the host (#1380).

## Examples

Each schema has `<type>/examples/<kind>-v1/valid/` and `invalid/`. The valid definitions include an empty draft, which has the right shape and is incomplete. The invalid ones include the v1 names that v2 replaces (`values`, `ans_format`, `roles`, `wc`, `sel`), so an unconverted document cannot pass as v2.

## Tests

`npm run test:schemas` (repository root) runs `__tests__/item-schemas.node-test.mjs`. It checks each schema's `$id`, that every object is closed and that the text content types match v1, validates the valid examples, checks that each invalid example fails at the expected location, and checks that the completeness cases above have the right shape. The design suite (`../design/__tests__/`) validates the definitions inside the design examples against these schemas.
