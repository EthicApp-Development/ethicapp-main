# Design v2 Schema

`ethicapp-design-v2.schema.json` (`$id` `https://schemas.ethicapp.local/design/ethicapp-design-v2.schema.json`) defines the `ethicapp-design/v2` document: the content of an activity design (epic #1321, roadmap #1294). It replaces `../ethicapp-v1.schema.json`, which stays as the legacy schema until every stored design is converted at the cutover.

## Document

```text
schemaVersion             "ethicapp-design/v2"
title                     string, may be empty
description               string, optional, may be empty
phases[]
  key                     UUID v4
  mode                    "individual" | "team"
  chat                    boolean
  anonymous               boolean
  stdntAmount             integer >= 1
  grouping_algorithm      "random" | "preserve" | null
  instructions            string, may be empty
  instructionsContentType "text/plain" | "text/markdown", optional
  hasInstructions         boolean, optional, missing means true
  durationMinutes         integer 1-180, optional
  prevPhasesResponse[]    keys of earlier phases
  externalServices        optional
    enabledServiceIds[]   service manifest ids
    configurations        { <service id>: { <field key>: scalar } }
    contextItemKeys[]     keys of items of this phase
  items[]
    key                   UUID v4
    type                  item type id, such as "semantic-differential"
    definitionSchema      "<type>/v<n>", such as "semantic-differential/v1"
    definition            object, validated by the item type registry
```

Required fields:

- root: `schemaVersion`, `title`, `phases`;
- phase: `key`, `mode`, `chat`, `anonymous`, `stdntAmount`, `grouping_algorithm`, `instructions`, `prevPhasesResponse`, `items`;
- item: `key`, `type`, `definitionSchema`, `definition`;
- `externalServices`: none.

Every object is closed (`additionalProperties: false`), so a field the schema does not define makes the document invalid. The document holds content only. `metainfo`, the design-level `type`, the `valid` flag, `public`, `locked`, `userOwned` and the fields of the designs row (`caseId`, `tags`, `languageCode` and the rest of `ROW_DERIVED_DESIGN_FIELDS`) are left out: the row's columns are their source of truth (roadmap decision 12).

Phase settings keep their v1 names and ranges, so `durationMinutes`, `grouping_algorithm`, `externalServices.configurations` and the text content types mean what `../README.md` says of v1. Three things change:

- every phase setting is required, individual phases included, so a phase never loses `chat`, `anonymous`, `stdntAmount` or `grouping_algorithm` when its mode changes. An individual phase writes `grouping_algorithm: null`. `"preserve"`, which the v1 schema omitted although the editor and the runtime use it, keeps the groups of the closest earlier team phase;
- `instructions` is required and may be empty. A missing `instructionsContentType` still means `text/plain`, as a missing `q_text_content_type` does in a semantic-differential definition;
- `prevPhasesResponse` names phase keys, and `externalServices.contextItemKeys` names the items the agents of the phase's enabled services receive as context (roadmap decision 6). A missing or empty `contextItemKeys` means every item of the phase. The upgrade from v1 writes every item's key.

## Phases without instructions

The designer chooses per phase whether it has instructions (#1491), for example when its items already say everything participants need. `hasInstructions: false` means the phase has none; a missing value means `true`, so documents written before the choice existed, takeout packages and designs converted from v1 keep the rule that every phase has instructions. The upgrade from v1 never writes the field.

A phase with `hasInstructions: false` keeps its `instructions`, which stay required and may hold text: turning the instructions off in the editor keeps what was typed, and turning them on again brings it back. Every reader treats such a phase as one without instructions, whatever text it keeps: completeness does not ask for them, and participants, the editor's participant preview, the activity dashboard and the context sent to external services get none. `ethicapp/common/modules/phase-instructions.js` holds the rule (`phaseHasInstructions`) and the way writers store it (`withPhaseHasInstructions`): `false` is written, and `true` is written as no field, so a phase with instructions looks as it did before #1491.

A correction of a running activity may turn a phase's instructions on or off (`PATCH /activities/:session_id/phases/:phase_id/instructions` with `hasInstructions`); turning them on needs a text that is not blank.

## Items

An item names its type and the schema its definition follows. The design schema accepts any well-formed item type id and leaves `definition` open. The item type registry (`ethicapp/backend/services/item-types/`, #1323) refuses a type it does not know, checks that `definitionSchema` is one of that type's definition schemas, and validates `definition` against it. Adding an item type then needs a new definition schema and a registry entry, and no new version of this schema.

A `definitionSchema` of `<type>/v<n>` is the file `../items/<type>/definition-v<n>.schema.json`. The types defined today are in [`../items/README.md`](../items/README.md): `semantic-differential/v1` and `rankable-list/v1`.

## Keys and references

Keys are lower-case UUIDs v4, as `crypto.randomUUID()` writes them (decision C). The editor and the upgrade generate them; they stay the same when a phase or an item moves and when the design is copied. Lower case is required so that references compare as plain strings.

Three rules on keys cannot be expressed in JSON Schema, which has no way to compare one value of a document with another:

| Rule | A design keeps it when |
| --- | --- |
| `unique-key` | phase keys and item keys, taken together, are all different |
| `previous-phase-not-earlier` | each `prevPhasesResponse` entry is the key of a phase that comes before this one |
| `context-item-not-in-phase` | each `externalServices.contextItemKeys` entry is the key of an item of the same phase |

Phases and items share one key space, so an item that carries a phase's key breaks `unique-key`. A phase key where an item key belongs, or the reverse, breaks the other two rules. These rules belong to the shape level of decision B: server-side validation (#1325) refuses a design that breaks them, as it refuses one that fails the schema. `__tests__/ethicapp-design-v2.schema.node-test.mjs` holds a reference implementation, `keyReferenceErrors`, and the examples in `examples/ethicapp-design-v2/invalid-references/` are the cases any implementation must reject. Each of them has the v2 shape and breaks exactly one rule.

Rankable-list element keys are checked by the registry, inside the item's definition (see `../items/README.md`).

## Shape and completeness

Decision B separates two levels:

- **Shape.** This schema, the item definition schemas and the key rules above. Texts may be empty and numbers incomplete, so a draft can always be saved. A design without phases, or a phase without items, has the right shape.
- **Completeness.** The registry's rules, computed on every save and stored with the design: at least one phase, at least one item per phase, non-empty texts where participants need them (the instructions of a phase only when it has instructions), a scale of at least two points, the justification rules of v1, the types available to launch, and no more items of a type in a phase than the type allows.

A phase may mix item types, each up to its limit per phase (epic #1364, decision J): three semantic-differential items and one rankable-list item. Open response and multiple choice will allow one each when their epics add them. The limits live in `ethicapp/common/modules/item-type-limits.js`, which the item type registry and the editor both read. A phase over a limit is reported as `too-many-items-of-type` at the phase's `items`, with the item `type` and the `limit`, once per phase and type. The schema does not check the limits, so a design over one, such as a converted v1 design with four questions in a phase, is saved as a draft and cannot be launched until the teacher moves the extra items to another phase.

## Validation errors

With closed objects, `@cfworker/json-schema` reports a declared property whose value fails twice more: as an `additionalProperties` error on the parent and a `False boolean schema.` error on the property. `leafErrors` in `__tests__/schema-test-support.mjs` drops those and the `oneOf`/`allOf` wrappers, keeping the error that says what is wrong. Code that reports validation errors to teachers should do the same.

## Examples

`examples/ethicapp-design-v2/` holds three directories:

- `valid/`: a design with semantic-differential and rankable-list items in the same phase and across phases, a draft with empty texts, a design with no phases, and a complete design with one phase without instructions (`hasInstructions: false`, its text kept) and one with `hasInstructions: true`;
- `invalid-shape/`: documents the schema rejects, such as an unknown field at each level, a v1 `metainfo`, a missing phase or item key, a key that is not a lower-case UUID v4, a previous phase given by index, and a `hasInstructions` that is not a boolean;
- `invalid-references/`: documents with the v2 shape that break one key rule, such as an item carrying a phase key, a previous phase that is an item key or a later phase, and a context item that is a phase key or an item of another phase.

## Tests

`npm run test:schemas` (repository root) runs `__tests__/ethicapp-design-v2.schema.node-test.mjs` with the other canonical schema tests. It checks the schema's conventions, validates every valid example and its key references, checks that each invalid-shape example fails at the expected location and that each invalid-references example breaks the expected rule, and validates every item definition in the valid examples against the schema its `definitionSchema` names.
