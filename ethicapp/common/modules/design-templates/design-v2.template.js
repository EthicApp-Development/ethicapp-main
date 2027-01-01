// Builders of `ethicapp-design/v2` documents and phases (epic #1321, #1329),
// for the design editor, the dashboard and their tests. The document holds
// content only (canonical-schemas/design/README.md): no metainfo, no
// design-level type, no `valid` flag and no row fields. Every phase setting
// is present, individual phases included, and each phase gets a new stable
// key.
import { newKey } from "../item-keys.js";

export const DESIGN_V2_SCHEMA_VERSION = "ethicapp-design/v2";

export const DEFAULT_TEAM_SIZE = 3;

/**
 * A new individual phase with every setting of the v2 schema, a new key, no
 * previous phases, no AI service enabled and the given items.
 * @param {{ items?: object[] }} [options]
 * @returns {object}
 */
export function newPhase({ items = [] } = {}) {
    return {
        key:                newKey(),
        mode:               "individual",
        chat:               true,
        anonymous:          true,
        stdntAmount:        DEFAULT_TEAM_SIZE,
        grouping_algorithm: null,
        instructions:       "",
        prevPhasesResponse: [],
        externalServices:   { enabledServiceIds: [], configurations: {} },
        items,
    };
}

/**
 * A new design document.
 * @param {string} [title]
 * @param {object[]} [phases]
 * @returns {{ schemaVersion: string, title: string, phases: object[] }}
 */
export function newDesignDocument(title = "", phases = []) {
    return {
        schemaVersion: DESIGN_V2_SCHEMA_VERSION,
        title:         typeof title === "string" ? title : "",
        phases,
    };
}
