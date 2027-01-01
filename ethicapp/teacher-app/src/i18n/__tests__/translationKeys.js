// Helpers of the catalog key check (catalogKeys.test.js): which keys some
// source texts pass to `t` as literals, which of them the catalogs lack, and
// which catalog keys no source names.
import { catalogText } from '@ethicapp/shared/i18n/catalogs.js';

// `t('key'`, `t("key"` and `t(`key`` without `${}`; not `split('x'` nor
// `format('x'`. Keys built at run time are not found and need their own check.
const STATIC_T_CALL = /(?<![\w$])t\(\s*(?:'([^'\\\n]+)'|"([^"\\\n]+)"|`([^`\\$]+)`)/g;

/** The keys passed to `t` as literals in some source texts, sorted. */
export function staticTranslationKeys(sourceTexts) {
  const keys = sourceTexts.flatMap((text) => (
    [...text.matchAll(STATIC_T_CALL)].map((match) => match[1] ?? match[2] ?? match[3])
  ));

  return [...new Set(keys)].sort();
}

// A word between two quotes of the same kind: 'key', "key" or `key`.
const QUOTED_WORD = /(['"`])([\w-]+)\1/g;

/** The words some source texts hold as whole string literals, as a set. */
export function quotedWords(sourceTexts) {
  return new Set(sourceTexts.flatMap((text) => [...text.matchAll(QUOTED_WORD)].map((match) => match[2])));
}

// The suffixes of keys built from a literal base: a count's `_one` and
// `_other`, and a notice's `_untitled` for an item without a title.
const BUILT_SUFFIX = /^(.+)_(one|other|untitled)$/;

/**
 * The keys among `keys` that no reader names: not a quoted word of the
 * sources (`words`, from quotedWords), nor built from one with a suffix of
 * BUILT_SUFFIX, nor starting with one of `prefixes`, nor in `readElsewhere`.
 */
export function keysWithoutReader(keys, { words, prefixes = [], readElsewhere = [] }) {
  const elsewhere = new Set(readElsewhere);
  return keys.filter((key) => {
    const built = key.match(BUILT_SUFFIX);
    return !words.has(key)
      && !(built && words.has(built[1]))
      && !prefixes.some((prefix) => key.startsWith(prefix))
      && !elsewhere.has(key);
  });
}

/** The keys among `keys` that have no text in any of `catalogs`. */
export function keysMissingFrom(keys, ...catalogs) {
  return keys.filter((key) => catalogs.every((catalog) => catalogText(catalog, key) === undefined));
}
