// The optional duration of a design phase (#1107, epic #1105):
// `phase.durationMinutes`, whole minutes from 1 to 180. A phase without the
// key has no clock. The key is never stored as null or 0, so a present key
// must hold a valid duration. canonical-schemas/design/ethicapp-design-v2.schema.json
// describes the same rule, and saving a design refuses a document that
// breaks it (helpers/design-validation.js, #1325).

export const PHASE_DURATION_MIN_MINUTES = 1;
export const PHASE_DURATION_MAX_MINUTES = 180;

export function isValidPhaseDuration(value) {
    return Number.isInteger(value)
        && value >= PHASE_DURATION_MIN_MINUTES
        && value <= PHASE_DURATION_MAX_MINUTES;
}
