// The parts of the design v2 contract (epic #1321) that the upgrade writes:
// the document's version marker, the item types a v1 design converts to, and
// the values a phase setting may hold. The schemas themselves are
// canonical-schemas/design/ethicapp-design-v2.schema.json and
// canonical-schemas/items/ (#1322); the item type registry (#1323) validates
// item definitions against them.

export const DESIGN_V2_SCHEMA_VERSION = "ethicapp-design/v2";

export const SEMANTIC_DIFFERENTIAL_TYPE = "semantic-differential";
export const SEMANTIC_DIFFERENTIAL_SCHEMA = "semantic-differential/v1";
export const RANKABLE_LIST_TYPE = "rankable-list";
export const RANKABLE_LIST_SCHEMA = "rankable-list/v1";

// v1 design types (`design.type`, canonical-schemas/ethicapp-v1.schema.json).
export const V1_SEMANTIC_DIFFERENTIAL = "semantic_differential";
export const V1_RANKING = "ranking";

export const PHASE_MODES = Object.freeze(["individual", "team"]);

// The grouping algorithms the v2 shape accepts, the ones the runtime knows
// (groupingAlgorithms in helpers/groups-helper.js): `random` forms new groups,
// `preserve` keeps those of the closest earlier team phase. A phase without
// grouping holds null. Whether a `preserve` phase has an earlier grouped phase
// is a reference rule of design validation (#1325), not checked here.
export const GROUPING_ALGORITHMS = Object.freeze(["random", "preserve", null]);

// The team size a phase without a valid one gets. The v2 shape requires it in
// every phase, individual phases included, where the v1 editor deletes it
// (phase-edition-helpers.js, updatePhaseType); 1 is the smallest valid size.
export const DEFAULT_TEAM_SIZE = 1;

// The scale size a semantic differential question without one gets: the
// editor's default for a new question (phase-edition-helpers.js, sdItemBuilder).
export const DEFAULT_SCALE_POINTS = 7;
