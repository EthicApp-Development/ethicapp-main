import { useEffect, useState } from 'react';
import { useLatest } from '../../dashboard/bar/useLatest.js';

function sameText(text) {
  return text;
}

/**
 * A search field of the case library (#1604, epic #1504), with the
 * magnifying glass inside. The field keeps what is being typed (a trailing
 * space included) while it matches `query`; after a pause of `debounceMs`
 * it hands the text to `onQueryChange`. A `query` that changes otherwise
 * (Back, Forward, "Clear filters") replaces the text.
 *
 * - `id`, `label`, `placeholder`, `className`;
 * - `query`: the search in force; `normalize(text)`: the search a text
 *   stands for (trimmed for the URL's), compared with `query`.
 */
export default function CasesSearch({
  id,
  label,
  placeholder,
  query,
  onQueryChange,
  debounceMs,
  normalize = sameText,
  className = ''
}) {
  const [text, setText] = useState(query);
  const [seenQuery, setSeenQuery] = useState(query);
  const onQueryChangeRef = useLatest(onQueryChange);
  const normalizeRef = useLatest(normalize);

  if (query !== seenQuery) {
    setSeenQuery(query);
    if (normalize(text) !== query) {
      setText(query);
    }
  }

  useEffect(() => {
    if (normalizeRef.current(text) === query) {
      return undefined;
    }
    const timer = setTimeout(() => onQueryChangeRef.current(text), debounceMs);
    return () => clearTimeout(timer);
  }, [text, query, debounceMs, normalizeRef, onQueryChangeRef]);

  return (
    <div className={`cases-search ${className}`.trim()}>
      <label htmlFor={id} className="visually-hidden">{label}</label>
      <input
        id={id}
        className="form-control"
        type="search"
        autoComplete="off"
        placeholder={placeholder}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <i className="fa-solid fa-magnifying-glass cases-search-icon" aria-hidden="true" />
    </div>
  );
}
