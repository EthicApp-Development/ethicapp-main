// Texts the case form builds from counts (#1607). The catalogs keep one key
// per form ("_one", "_other"), as the rest of the teacher app does.

/** How many problems, as the editor bar and the index say it. */
export function problemCountText(t, count) {
  return count === 1 ? t('case_editor_problems_one') : t('case_editor_problems_other', { count });
}
