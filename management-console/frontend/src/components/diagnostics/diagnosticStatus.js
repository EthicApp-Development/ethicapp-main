/**
 * The status a diagnostics check shows (StatusBadge.jsx): skipped without a
 * result or when the check was skipped, else ok or failed.
 * @param {{ ok?: boolean, skipped?: boolean }|null|undefined} result
 * @returns {'ok'|'failed'|'skipped'}
 */
export function statusOf(result) {
  if (!result) {
    return 'skipped';
  }

  if (result.skipped) {
    return 'skipped';
  }

  return result.ok ? 'ok' : 'failed';
}
