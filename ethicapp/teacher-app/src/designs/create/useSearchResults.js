import { useEffect, useState } from 'react';
import { useLatest } from '../../dashboard/bar/useLatest.js';

/**
 * The results of an API search for what the teacher types (#1553, epic
 * #1505), a short pause after they stop typing: `{ results, searching }`.
 * A query shorter than `minLength` has no results and sends no request; an
 * answer to an older query is dropped.
 *
 * @param {string} query
 * @param {(query: string) => Promise<object[]>} search
 */
export function useSearchResults(query, search, { delay = 200, minLength = 2 } = {}) {
  const [answer, setAnswer] = useState({ query: '', results: [] });
  const searchRef = useLatest(search);
  const trimmed = String(query ?? '').trim();
  const searchable = trimmed.length >= minLength;

  useEffect(() => {
    if (!searchable) {
      return undefined;
    }
    let active = true;
    const timer = setTimeout(async () => {
      let results = [];
      try {
        results = await searchRef.current(trimmed);
      } catch (error) {
        console.error('[useSearchResults] The search failed.', error);
      }
      if (active) {
        setAnswer({ query: trimmed, results: Array.isArray(results) ? results : [] });
      }
    }, delay);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [trimmed, searchable, delay, searchRef]);

  if (!searchable) {
    return { results: [], searching: false };
  }
  const current = answer.query === trimmed;
  return { results: current ? answer.results : [], searching: !current };
}
