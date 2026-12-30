// Tag search for a design's tags (#1552, epic #1505): GET /tags/search
// (ethicapp/backend/controllers/tags.js), as the AngularJS
// TagCatalogService calls it.
import { teacherApi } from '../../api/teacherApi.js';
import { okResult } from '../../api/apiAnswers.js';

/** The shortest query GET /tags/search answers with tags. */
export const TAG_SEARCH_MIN_LENGTH = 2;

/**
 * @param {{ get: Function }} api - An API client (createApiClient), such as
 *     the page's `teacherApi`.
 */
export function createTagsApi(api) {
  return {
    /**
     * The active tags usable for `scope` that match the query (at most 12),
     * labelled in `locale`: `{ id, code, label, description, categoryCode,
     * categoryLabel }`. A query shorter than two characters resolves an
     * empty list without a request.
     * @param {string} query
     * @param {{ scope?: 'design'|'case', locale?: string }} [options]
     * @returns {Promise<object[]>}
     */
    async search(query, { scope = 'design', locale } = {}) {
      const q = String(query ?? '').trim();
      if (q.length < TAG_SEARCH_MIN_LENGTH) {
        return [];
      }
      const body = await api.get('/tags/search', { query: { q, scope, locale } });
      return okResult(body, '/tags/search', Array.isArray);
    }
  };
}

/** The page's tags API, over teacherApi. */
export const tagsApi = createTagsApi(teacherApi);
