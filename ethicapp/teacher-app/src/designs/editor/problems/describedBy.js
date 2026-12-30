/**
 * The ids a field is described by (`aria-describedby`), without the empty
 * ones, or undefined when none is left (#1559).
 * @param {...(string|false|null|undefined)} ids
 * @returns {string|undefined}
 */
export function describedByOf(...ids) {
  const joined = ids.filter(Boolean).join(' ');
  return joined === '' ? undefined : joined;
}
