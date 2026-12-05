// Facts about this installation that the bundled legal texts state as values
// instead of hardcoding them (#1246). The auth frontend receives them through
// GET /api/auth/institution.

const MONTH_DAY_PATTERN = /^(\d{2})-(\d{2})$/;
// February has 29: a schedule may name the leap day.
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isMonthDay(entry) {
  const match = MONTH_DAY_PATTERN.exec(entry);
  if (!match) {
    return false;
  }

  const month = Number(match[1]);
  const day = Number(match[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= DAYS_IN_MONTH[month - 1];
}

/**
 * Reads STUDENT_ANONYMIZATION_WINDOW_SCHEDULE: a comma-separated list of
 * `MM-DD` dates, for example `06-30` or `01-01,07-01`.
 *
 * Returns the dates in calendar order without duplicates. Returns an empty
 * list when the value is absent or when any entry is not a real `MM-DD` date:
 * the privacy policy then says only that anonymization is periodic, which is
 * better than stating part of a schedule nobody can vouch for. No default is
 * applied here, so an installation that sets nothing shows no dates.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
export function parseAnonymizationSchedule(value) {
  const entries = String(value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (entries.length === 0 || !entries.every(isMonthDay)) {
    return [];
  }

  return [...new Set(entries)].sort();
}

/**
 * Whether the installation has an AI Additions connection. The connection is
 * the single row of `ai_additions_connection` (V22), which the management
 * console writes; without it EthicApp makes no AI calls.
 *
 * @param {{ query: (sql: string) => Promise<{ rows: unknown[] }> }} db
 * @returns {Promise<boolean>}
 */
export async function hasAiAdditionsConnection(db) {
  const result = await db.query(
    `
      SELECT 1
      FROM ai_additions_connection
      WHERE id = 1
      LIMIT 1
    `
  );

  return result.rows.length > 0;
}
