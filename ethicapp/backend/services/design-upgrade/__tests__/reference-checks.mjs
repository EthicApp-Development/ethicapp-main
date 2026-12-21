// Test-only checks of the key rules the design v2 schema cannot express
// (epic #1321): keys unique within the design, `prevPhasesResponse` naming
// earlier phases, and `contextItemKeys` naming items of the same phase.
// Design validation on save (#1325) owns these rules; until it merges, the
// tests add them to upgradeDesignV1ToV2's default shape validation, so every
// converted fixture is checked against both.
import { validateDesignV2Shape } from "../design-v2-shape.js";

export function referenceErrors(document) {
    const errors = [];
    const seen = new Set();
    const claim = (key, path) => {
        if (seen.has(key)) {
            errors.push({ path, error: `Duplicate key ${key}` });
        }
        seen.add(key);
    };
    const earlierPhaseKeys = new Set();
    document.phases.forEach((phase, phaseIndex) => {
        const phasePath = `/phases/${phaseIndex}`;
        claim(phase.key, `${phasePath}/key`);
        phase.prevPhasesResponse.forEach((key, index) => {
            if (!earlierPhaseKeys.has(key)) {
                errors.push({
                    path:  `${phasePath}/prevPhasesResponse/${index}`,
                    error: `Not an earlier phase: ${key}`,
                });
            }
        });
        const itemKeys = new Set();
        phase.items.forEach((item, itemIndex) => {
            const itemPath = `${phasePath}/items/${itemIndex}`;
            claim(item.key, `${itemPath}/key`);
            itemKeys.add(item.key);
            (item.definition.elements ?? []).forEach((element, elementIndex) => {
                claim(element.key, `${itemPath}/definition/elements/${elementIndex}/key`);
            });
        });
        (phase.externalServices?.contextItemKeys ?? []).forEach((key, index) => {
            if (!itemKeys.has(key)) {
                errors.push({
                    path:  `${phasePath}/externalServices/contextItemKeys/${index}`,
                    error: `Not an item of the phase: ${key}`,
                });
            }
        });
        earlierPhaseKeys.add(phase.key);
    });
    return errors;
}

/**
 * The default shape validation, then, on a document of the right shape, the
 * key rules.
 * @param {object} document
 * @returns {Array<object>} Empty when valid.
 */
export function validateWithReferences(document) {
    const shapeErrors = validateDesignV2Shape(document);
    return shapeErrors.length > 0 ? shapeErrors : referenceErrors(document);
}

/**
 * A key generator that counts: UUID v4 strings whose last group is the count.
 */
export function counterKeys() {
    let count = 0;
    return () => {
        count += 1;
        return `00000000-0000-4000-8000-${String(count).padStart(12, "0")}`;
    };
}
