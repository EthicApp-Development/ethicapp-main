import { useEffect, useState } from 'react';

/**
 * Below this width of the main column, in CSS pixels, every item panel takes
 * the whole row (frames J and K of the dashboard proposal).
 */
export const ONE_COLUMN_BELOW_PX = 900;

function oneColumnAt(width, previous) {
  // A hidden element measures 0: it keeps what it had.
  return width > 0 ? width < ONE_COLUMN_BELOW_PX : previous;
}

/**
 * Whether the element of `ref` is narrower than ONE_COLUMN_BELOW_PX,
 * following its width with a ResizeObserver: the main column's width, not
 * the window's, since the rail and the side panel take part of the window.
 * False where ResizeObserver is missing.
 * @param {{ current: Element|null }} ref
 * @returns {boolean}
 */
export function useOneColumn(ref) {
  const [oneColumn, setOneColumn] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    // The observer reports the element's first size as soon as it observes it.
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      const width = entry?.contentRect?.width ?? element.getBoundingClientRect().width;
      setOneColumn((previous) => oneColumnAt(width, previous));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return oneColumn;
}
