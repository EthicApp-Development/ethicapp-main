import { DESIGNS_PAGE_SIZE } from '@ethicapp/teacher-helpers/designs-table.js';
import { useState } from 'react';

/**
 * How many rows a list shows before "Show more", and the function that
 * shows more. A new `resetKey` (another tab, filter or search) starts again
 * from one page.
 */
export function useVisibleCount(resetKey, pageSize = DESIGNS_PAGE_SIZE) {
  const [state, setState] = useState({ key: resetKey, count: pageSize });
  const count = state.key === resetKey ? state.count : pageSize;
  const showMore = () => setState({ key: resetKey, count: count + pageSize });
  return [count, showMore];
}
