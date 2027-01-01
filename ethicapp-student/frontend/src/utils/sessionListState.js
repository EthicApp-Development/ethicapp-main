/**
 * What the list of the student's sessions shows (components/SessionList.jsx),
 * derived while rendering from the last answer and the page chosen, so that
 * no effect resets state when the list reloads.
 *
 * An answer is tagged with the request it answers: the list's `refreshKey`
 * and the translator `t` its error message was written with. An answer to an
 * older request means the current one is still loading.
 */

const SIGNED_OUT_VIEW = Object.freeze({ sessions: Object.freeze([]), loading: false, error: '' });
const LOADING_VIEW = Object.freeze({ sessions: Object.freeze([]), loading: true, error: '' });

/**
 * The answer of GET sessions, tagged with its request.
 * @param {{ refreshKey: unknown, t: Function }} request
 * @param {{ data?: unknown, error?: string }} outcome - The data read, or the
 *     error message when the read failed.
 */
export function sessionListAnswer({ refreshKey, t }, { data, error = '' }) {
  return {
    refreshKey,
    t,
    sessions: !error && Array.isArray(data) ? data : [],
    error
  };
}

/**
 * The sessions, loading flag and error the list shows.
 * @param {object|null} answer - sessionListAnswer()'s last answer, or null.
 * @param {{ isAuthenticated: boolean, refreshKey: unknown, t: Function }} request
 * @returns {{ sessions: Array<object>, loading: boolean, error: string }}
 */
export function sessionListView(answer, { isAuthenticated, refreshKey, t }) {
  if (!isAuthenticated) {
    return SIGNED_OUT_VIEW;
  }

  if (!answer || !Object.is(answer.refreshKey, refreshKey) || answer.t !== t) {
    return LOADING_VIEW;
  }

  return { sessions: answer.sessions, loading: false, error: answer.error };
}

/**
 * What sends the list back to its first page when it changes: a reload, a
 * sign-in or sign-out, or another way of showing it.
 * @param {{ refreshKey: unknown, isAuthenticated: boolean, limit?: number,
 *     enablePagination?: boolean, pageSize?: number }} options
 * @returns {string}
 */
export function sessionListPageKey({ refreshKey, isAuthenticated, limit, enablePagination, pageSize }) {
  return JSON.stringify([
    refreshKey ?? null,
    Boolean(isAuthenticated),
    limit ?? null,
    Boolean(enablePagination),
    pageSize ?? null
  ]);
}

/**
 * The page the student chose, or the first page when the list changed since.
 * @param {{ key: string, page: number }} pageState
 * @param {string} pageKey - sessionListPageKey() now.
 * @returns {number}
 */
export function currentSessionListPage(pageState, pageKey) {
  return pageState?.key === pageKey ? pageState.page : 1;
}

/**
 * The page state after the student picks a page: a number, or a function of
 * the current page.
 * @param {{ key: string, page: number }} pageState
 * @param {string} pageKey
 * @param {number|((page: number) => number)} next
 * @returns {{ key: string, page: number }}
 */
export function nextSessionListPage(pageState, pageKey, next) {
  const page = typeof next === 'function' ? next(currentSessionListPage(pageState, pageKey)) : next;
  return { key: pageKey, page };
}
