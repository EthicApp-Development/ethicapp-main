/**
 * The retention and limits of teachers' takeout imports (#1461, epic #1460),
 * in one place. Only the package size limit is configurable
 * (import-package-size.js); these are constants on purpose.
 *
 * - A teacher has at most MAX_IMPORTS_IN_PROGRESS_PER_USER import in
 *   progress (uploaded or processing). The partial unique index
 *   takeout_imports_one_in_progress (V62) enforces it; a second upload while
 *   one is in progress is refused with IMPORT_IN_PROGRESS.
 * - The uploaded package is deleted as soon as the import ends, completed or
 *   failed. The row, with its progress, error code and summary, stays for
 *   IMPORT_RECORD_RETENTION_MS after it ended, and is then deleted.
 * - The processor imports IMPORTS_PER_BATCH package at a time. A claim
 *   keeps other processes away for IMPORT_LEASE_MS, and every progress write
 *   extends it by as much, so only an import that stops reporting progress
 *   for that long (its process died) is claimed again.
 * - Files under takeout-imports/ that no import owns (an upload abandoned
 *   half-way, a package whose row is gone) are deleted by a sweep that runs
 *   with the retention rules, at most once every ORPHAN_SWEEP_INTERVAL_MS,
 *   and leaves alone any file modified in the last ORPHAN_MIN_AGE_MS. An
 *   upload in progress keeps its partial file fresh.
 */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const MAX_IMPORTS_IN_PROGRESS_PER_USER = 1;

export const IMPORT_RECORD_RETENTION_DAYS = 30;
export const IMPORT_RECORD_RETENTION_MS = IMPORT_RECORD_RETENTION_DAYS * DAY_MS;

export const IMPORTS_PER_BATCH = 1;

export const IMPORT_LEASE_MS = 10 * MINUTE_MS;

// An import still in progress this long after its upload fails with
// IMPORT_TIMED_OUT instead of being attempted again, so that a package that
// keeps crashing the process does not hold the teacher's slot for ever.
export const MAX_IN_PROGRESS_MS = DAY_MS;

export const ORPHAN_SWEEP_INTERVAL_MS = 15 * MINUTE_MS;
export const ORPHAN_MIN_AGE_MS = HOUR_MS;

// How often the processor looks for due imports.
export const PROCESSING_INTERVAL_MS = 15 * 1000;
