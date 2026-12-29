// A window.matchMedia over a viewport width that tests change, for the
// dashboard's breakpoints (min-width / max-width in px only).
import { vi } from 'vitest';

function matches(query, width) {
  return query.split(/\s+and\s+/).every((part) => {
    const min = /\(min-width:\s*(\d+(?:\.\d+)?)px\)/.exec(part);
    const max = /\(max-width:\s*(\d+(?:\.\d+)?)px\)/.exec(part);
    if (min) {
      return width >= Number(min[1]);
    }
    if (max) {
      return width <= Number(max[1]);
    }
    return true;
  });
}

/**
 * Installs the fake on `window` at `width` px; `resize(width)` changes the
 * width and tells the queries whose answer changed.
 */
export function installMatchMedia(width) {
  let current = width;
  const queries = [];

  vi.stubGlobal('matchMedia', (query) => {
    const listeners = new Set();
    const entry = {
      media: query,
      get matches() {
        return matches(query, current);
      },
      addEventListener: (type, listener) => listeners.add(listener),
      removeEventListener: (type, listener) => listeners.delete(listener),
      listeners
    };
    queries.push(entry);
    return entry;
  });

  return {
    resize(next) {
      const before = queries.map((query) => query.matches);
      current = next;
      queries.forEach((query, index) => {
        if (query.matches !== before[index]) {
          query.listeners.forEach((listener) => listener({ matches: query.matches, media: query.media }));
        }
      });
    }
  };
}
