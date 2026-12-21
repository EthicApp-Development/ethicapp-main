// A test-only validator of the design v2 contract (epic #1321), injected as
// upgradeDesignV1ToV2's `options.validate` until the real design v2 schema
// (#1322) and the item type registry (#1323) merge. It checks the shape with
// design-v2-contract.schema.json and the references the schema cannot:
// keys unique within the design, `prevPhasesResponse` naming earlier phases,
// and `contextItemKeys` naming items of the same phase.
/* global URL */
import fs from "node:fs";
import { Validator } from "@cfworker/json-schema";

const schema = JSON.parse(
    fs.readFileSync(new URL("./design-v2-contract.schema.json", import.meta.url), "utf8"),
);
const shapeValidator = new Validator(schema, "2020-12", false);

function referenceErrors(document) {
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
 * @param {object} document
 * @returns {Array<{ path: string, error: string }>} Empty when valid.
 */
export function validateAgainstContract(document) {
    const result = shapeValidator.validate(document);
    if (!result.valid) {
        return result.errors.map(({ instanceLocation, error }) => ({
            path: instanceLocation.replace(/^#/u, ""),
            error,
        }));
    }
    return referenceErrors(document);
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
