// The correction rules of each item type the dashboard can correct (epic
// #1414, #1423), as the server's item type registry declares them
// (backend/services/item-types/, each type's `corrections`): `textFields`
// may change without a restart; every other definition field is structural.
// `defaults` stand for missing fields.
//
// The backend's suite compares these with the registry's
// (backend/services/item-types/__tests__/corrections.node-test.mjs), which
// is why this module imports nothing: Node loads it there as it is. The
// type is spelled out for the same reason; that test also checks it.
export const ITEM_CORRECTION_RULES = Object.freeze({
    "semantic-differential": Object.freeze({
        textFields: Object.freeze(["q_text", "l_pole", "r_pole"]),
        defaults:   Object.freeze({ q_text_content_type: "text/plain" }),
    }),
});
