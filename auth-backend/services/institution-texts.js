// The effective text of a legal or informational document (epic #1245): what
// the installation published in institution_text_versions (V48), or the
// bundled text that ships with the auth frontend.
//
// The current row of a document and locale is the one with the highest
// version. A document and locale without rows, or whose current row has no
// content (the installation returned to the bundled text), shows the bundled
// text. Rows never change once inserted, so a row id names one exact text
// for good.

// The document keys and locales that institution_text_versions accepts.
export const TEXT_DOCUMENT_KEYS = Object.freeze(['privacy', 'terms', 'cookie-notice', 'sign-up-notice']);
export const TEXT_LOCALES = Object.freeze(['es_CL', 'en_US']);

// Single-institution installations: every text belongs to institution 1.
const INSTITUTION_ID = 1;

export function isTextDocumentKey(value) {
  return TEXT_DOCUMENT_KEYS.includes(value);
}

export function isTextLocale(value) {
  return TEXT_LOCALES.includes(value);
}

/**
 * The effective text of a document in a locale.
 *
 * - `source`: `installation` when the installation's text applies, `bundled`
 *   when the bundled text does.
 * - `content`: the installation's Markdown, or null when the bundled text
 *   applies.
 * - `id`, `version`, `publishedAt`: the row that decides, which is the
 *   installation's version or its return to the bundled text; all null when
 *   the document and locale have no row.
 *
 * Never returns who published the row or why.
 *
 * @param {{ query: (sql: string, params: unknown[]) => Promise<{ rows: object[] }> }} db
 * @param {string} documentKey One of TEXT_DOCUMENT_KEYS.
 * @param {string} locale One of TEXT_LOCALES.
 */
export async function findEffectiveText(db, documentKey, locale) {
  const result = await db.query(
    `
      SELECT id, version, content, published_at
      FROM institution_text_versions
      WHERE institution_id = $1
        AND document_key = $2
        AND locale = $3
      ORDER BY version DESC
      LIMIT 1
    `,
    [INSTITUTION_ID, documentKey, locale]
  );
  const row = result.rows[0];

  if (!row) {
    return { documentKey, locale, source: 'bundled', content: null, id: null, version: null, publishedAt: null };
  }

  const content = typeof row.content === 'string' ? row.content : null;
  return {
    documentKey,
    locale,
    source: content === null ? 'bundled' : 'installation',
    content,
    // bigserial arrives as a string; ids stay far below 2^53.
    id: Number(row.id),
    version: Number(row.version),
    publishedAt: new Date(row.published_at).toISOString()
  };
}
