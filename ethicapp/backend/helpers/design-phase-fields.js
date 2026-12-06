// The fields of a design phase that hold one name out of a fixed list:
// `phase.mode` and `phase.grouping_algorithm`. The interface shows both as a
// translated label and the backend picks code by them, so a save keeps
// anything else out of a stored design.
// canonical-schemas/ethicapp-v1.schema.json describes the same fields.

import { groupingAlgorithms } from "./groups-helper.js";

export const PHASE_MODES = Object.freeze(["individual", "team"]);
export const INVALID_PHASE_FIELDS_CODE = "INVALID_PHASE_FIELDS";

function isAbsent(value) {
    return value === undefined || value === null;
}

export function isValidPhaseMode(value) {
    return isAbsent(value) || PHASE_MODES.includes(value);
}

// The design editor stores null for a phase without grouping.
export function isValidGroupingAlgorithm(value) {
    return isAbsent(value)
        || (typeof value === "string" && Object.hasOwn(groupingAlgorithms, value));
}

/**
 * The phases of a design whose mode or grouping algorithm is present but is
 * not one of the known names.
 *
 * @param {object} design a design document (`designs.design`)
 * @returns {Array<{ phaseIndex: number, field: string }>} 0-based, in design
 *   order. Empty for a design without phases.
 */
export function invalidPhaseFields(design) {
    const phases = Array.isArray(design?.phases) ? design.phases : [];
    const invalid = [];
    phases.forEach((phase, phaseIndex) => {
        if (phase === null || typeof phase !== "object") {
            return;
        }
        if (!isValidPhaseMode(phase.mode)) {
            invalid.push({ phaseIndex, field: "mode" });
        }
        if (!isValidGroupingAlgorithm(phase.grouping_algorithm)) {
            invalid.push({ phaseIndex, field: "grouping_algorithm" });
        }
    });
    return invalid;
}

/**
 * The 400 answer for a design with an unknown phase mode or grouping
 * algorithm, or null when every phase is valid.
 */
export function phaseFieldsRefusal(design) {
    const errors = invalidPhaseFields(design);
    if (errors.length === 0) {
        return null;
    }
    return {
        status: 400,
        body:   {
            status:  "err",
            code:    INVALID_PHASE_FIELDS_CODE,
            message: `A phase mode must be one of: ${PHASE_MODES.join(", ")}. `
                + `A grouping algorithm must be one of: ${Object.keys(groupingAlgorithms).join(", ")}.`,
            errors,
        },
    };
}
