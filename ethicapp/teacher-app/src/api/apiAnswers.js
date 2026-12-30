// Small readers the API modules of the designs area (#1552, epic #1505), the
// activities area and the profile's takeout share: id checks before a path is
// built, and the check of an answer's shape. In src/designs/api/ until #1585.

/** The error an answer of an unexpected shape rejects with. */
export function invalidAnswer(path) {
  return new Error(`Unexpected answer from ${path}.`);
}

/**
 * A positive integer id, or a TypeError before any request is sent: an id
 * that is not one would build another path.
 * @param {unknown} value
 * @param {string} what - What the id names, for the message.
 * @returns {number}
 */
export function positiveId(value, what) {
  const id = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new TypeError(`Not a ${what} id: ${String(value)}`);
  }
  return id;
}

/** A path segment for an id the server chose, such as a service id. */
export function pathSegment(value, what) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`Not a ${what}: ${String(value)}`);
  }
  return encodeURIComponent(value);
}

/** The `result` of an `{ status: "ok", result }` answer, or an Error. */
export function okResult(body, path, isExpected = (result) => result !== undefined) {
  if (body?.status === 'ok' && isExpected(body.result)) {
    return body.result;
  }
  throw invalidAnswer(path);
}

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** A content revision as the server writes it, or null. */
export function contentRevisionOf(value) {
  return Number.isSafeInteger(value) && value >= 1 ? value : null;
}
