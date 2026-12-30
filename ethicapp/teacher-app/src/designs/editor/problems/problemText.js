/**
 * "3 problems", "1 problem" or "No problems" (#1559), for the counter and
 * the marks.
 * @param {(key: string, params?: object) => string} t
 * @param {number} count
 */
export function problemCountText(t, count) {
  if (count === 0) {
    return t('design_editor_problems_none');
  }
  return count === 1 ? t('design_editor_problems_count_one') : t('design_editor_problems_count', { count });
}
