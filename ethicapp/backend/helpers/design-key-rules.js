// The key rules of an `ethicapp-design/v2` document that JSON Schema cannot
// express (epic #1321; canonical-schemas/design/README.md, "Keys and
// references"). They belong to the shape level of decision B: a design that
// breaks one is refused on save, as one that fails the schema is.
//
// - `unique-key`: phase keys and item keys, taken together, are all
//   different. A repeated key is reported at each place after the first.
// - `previous-phase-not-earlier`: each `prevPhasesResponse` entry is the key
//   of a phase that comes before this one.
// - `context-item-not-in-phase`: each `externalServices.contextItemKeys`
//   entry is the key of an item of the same phase.
//
// Rankable-list element keys live inside an item's definition and are the
// item type registry's (services/item-types/rankable-list.js).
//
// The rules assume a document that matches the design v2 schema; run them
// only once it does. Errors are `{ code, path, key }`: `path` is a JSON
// Pointer (RFC 6901) into the document and `key` the offending value. The
// reference implementation is `keyReferenceErrors` in
// canonical-schemas/design/__tests__/ethicapp-design-v2.schema.node-test.mjs.

export const KEY_RULE_CODES = Object.freeze({
    UNIQUE_KEY:                 "unique-key",
    PREVIOUS_PHASE_NOT_EARLIER: "previous-phase-not-earlier",
    CONTEXT_ITEM_NOT_IN_PHASE:  "context-item-not-in-phase",
});

/**
 * The key rule errors of a v2 design document of the right shape, in
 * document order, empty when it keeps every rule.
 * @param {{ phases: Array<object> }} document
 * @returns {Array<{ code: string, path: string, key: string }>}
 */
export function keyRuleErrors(document) {
    const errors = [];
    const seenKeys = new Set();
    const claim = (key, path) => {
        if (seenKeys.has(key)) {
            errors.push({ code: KEY_RULE_CODES.UNIQUE_KEY, path, key });
        }
        seenKeys.add(key);
    };

    const earlierPhaseKeys = new Set();
    document.phases.forEach((phase, phaseIndex) => {
        const phasePath = `/phases/${phaseIndex}`;
        claim(phase.key, `${phasePath}/key`);
        phase.items.forEach((item, itemIndex) => {
            claim(item.key, `${phasePath}/items/${itemIndex}/key`);
        });

        phase.prevPhasesResponse.forEach((key, index) => {
            if (!earlierPhaseKeys.has(key)) {
                errors.push({
                    code: KEY_RULE_CODES.PREVIOUS_PHASE_NOT_EARLIER,
                    path: `${phasePath}/prevPhasesResponse/${index}`,
                    key,
                });
            }
        });

        const phaseItemKeys = new Set(phase.items.map(item => item.key));
        (phase.externalServices?.contextItemKeys ?? []).forEach((key, index) => {
            if (!phaseItemKeys.has(key)) {
                errors.push({
                    code: KEY_RULE_CODES.CONTEXT_ITEM_NOT_IN_PHASE,
                    path: `${phasePath}/externalServices/contextItemKeys/${index}`,
                    key,
                });
            }
        });

        earlierPhaseKeys.add(phase.key);
    });
    return errors;
}
