// Helpers over translation catalogs (#1509): plain objects whose leaves are
// strings, nested or flat, read by `createCatalogTranslator` (translator.js)
// with dotted keys.

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function mergeInto(target, source) {
  for (const [key, value] of Object.entries(source ?? {})) {
    target[key] = isPlainObject(value)
      ? mergeInto(isPlainObject(target[key]) ? { ...target[key] } : {}, value)
      : value;
  }

  return target;
}

/**
 * Merges catalogs into a new one, nested objects included; on the same key, a
 * later catalog wins. The arguments are not modified.
 * @param {...object} catalogs
 * @returns {object}
 */
export function mergeCatalogs(...catalogs) {
  return catalogs.reduce((merged, catalog) => mergeInto(merged, catalog), {});
}

/**
 * The text a catalog holds for a dotted key, or undefined when the key is
 * missing or names a group of keys instead of a text.
 * @param {object} catalog
 * @param {string} dottedKey
 * @returns {string | undefined}
 */
export function catalogText(catalog, dottedKey) {
  const value = String(dottedKey)
    .split('.')
    .reduce((node, segment) => (
      isPlainObject(node) && Object.hasOwn(node, segment) ? node[segment] : undefined
    ), catalog);

  return typeof value === 'string' ? value : undefined;
}

/**
 * The `{{ name }}` placeholders of a text, sorted and without repeats, in the
 * form the translator fills.
 * @param {string} text
 * @returns {string[]}
 */
export function placeholdersOf(text) {
  const names = [...String(text).matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]);
  return [...new Set(names)].sort();
}
