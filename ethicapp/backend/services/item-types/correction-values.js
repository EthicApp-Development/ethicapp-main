// How corrections compare values (epic #1414): structurally, as JSON would
// store them. Key order does not matter, a property holding `undefined` is
// the same as a missing one, and array order matters.

export function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function definedKeys(object) {
    return Object.keys(object).filter(key => object[key] !== undefined);
}

/**
 * Whether two JSON-like values are the same: equal primitives, arrays with
 * the same values in the same order, or objects with the same defined
 * properties holding the same values, in any order.
 * @param {unknown} left
 * @param {unknown} right
 * @returns {boolean}
 */
export function sameValue(left, right) {
    if (Object.is(left, right)) {
        return true;
    }
    if (Array.isArray(left) || Array.isArray(right)) {
        return Array.isArray(left)
            && Array.isArray(right)
            && left.length === right.length
            && left.every((value, index) => sameValue(value, right[index]));
    }
    if (isPlainObject(left) && isPlainObject(right)) {
        const leftKeys = definedKeys(left);
        const rightKeys = definedKeys(right);
        return leftKeys.length === rightKeys.length
            && leftKeys.every(key => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
    }
    return false;
}

/**
 * A copy of a JSON-like value without the object properties that hold
 * `undefined`, at any depth, as JSON would store it. The schema validator
 * cannot take `undefined`, and corrections treat it as a missing property.
 * @param {unknown} value
 * @returns {unknown}
 */
export function withoutUndefined(value) {
    if (Array.isArray(value)) {
        return value.map(withoutUndefined);
    }
    if (isPlainObject(value)) {
        return Object.fromEntries(Object.entries(value)
            .filter(([, field]) => field !== undefined)
            .map(([key, field]) => [key, withoutUndefined(field)]));
    }
    return value;
}

// A field's value, or its default when the object leaves it out.
function valueOf(object, field, defaults) {
    const value = object[field];
    return value === undefined && Object.hasOwn(defaults, field) ? defaults[field] : value;
}

/**
 * The top-level fields whose values differ between two objects, sorted by
 * name. A field present on one side only counts as changed, unless its value
 * there is `undefined` or equals the field's default, which stands for the
 * missing side (for example a missing content type, which means text/plain).
 * @param {object} before
 * @param {object} after
 * @param {Readonly<Record<string, unknown>>} [defaults]
 * @returns {string[]}
 */
export function changedFields(before, after, defaults = {}) {
    const fields = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...fields]
        .filter(field => !sameValue(
            valueOf(before, field, defaults),
            valueOf(after, field, defaults),
        ))
        .sort();
}
