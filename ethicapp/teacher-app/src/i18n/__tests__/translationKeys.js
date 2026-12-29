// Helpers of the catalog key check (catalogKeys.test.js): which keys some
// source texts pass to `t` as literals, and which of them the catalogs lack.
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

/** The keys among `keys` that have no text in any of `catalogs`. */
export function keysMissingFrom(keys, ...catalogs) {
  return keys.filter((key) => catalogs.every((catalog) => catalogText(catalog, key) === undefined));
}
