/**
 * The retention and limits of teachers' takeout packages (epic #1296, review
 * decisions 3 and 4), in one place. They are constants on purpose: no
 * environment variable changes them.
 *
 * - A package can be downloaded any number of times for
 *   PACKAGE_RETENTION_MS after it is ready; the processor then marks it
 *   expired and deletes its file.
 * - A teacher has at most MAX_REQUESTS_IN_PROGRESS_PER_USER request in
 *   progress (requested or processing). The partial unique index
 *   takeout_requests_one_in_progress (V52) enforces it; asking again while
 *   one is in progress returns that one.
 * - A new request replaces the previous package: recording it marks the
 *   teacher's ready package expired, and the processor deletes its file
 *   before it builds the next package.
 * - The processor builds PACKAGES_PER_BATCH package at a time.
 * - Files under takeouts/ that no request owns any more (a partial file left
 *   by a process that died mid-build, a package whose request is gone) are
 *   deleted by a sweep that runs with the retention rules, at most once
 *   every ORPHAN_SWEEP_INTERVAL_MS, and leaves alone any file modified in
 *   the last ORPHAN_MIN_AGE_MS (takeout-orphan-sweep.js).
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const PACKAGE_RETENTION_DAYS = 7;
export const PACKAGE_RETENTION_MS = PACKAGE_RETENTION_DAYS * DAY_MS;

export const MAX_REQUESTS_IN_PROGRESS_PER_USER = 1;

export const PACKAGES_PER_BATCH = 1;

// How long a claim keeps other processes away from a package being built.
// A build that takes longer may be claimed again by another process.
export const BUILD_LEASE_MS = 30 * 60 * 1000;

// A request still in progress this long after it was recorded fails with
// REQUEST_TIMED_OUT instead of being attempted again, so that a build that
// keeps crashing the process does not hold the teacher's slot for ever.
export const MAX_IN_PROGRESS_MS = DAY_MS;

// How often the orphaned file sweep runs, and how old a file must be for it
// to be deleted.
export const ORPHAN_SWEEP_INTERVAL_MS = 15 * 60 * 1000;
export const ORPHAN_MIN_AGE_MS = 60 * 1000;

// How often the processor looks for due requests.
export const PROCESSING_INTERVAL_MS = 15 * 1000;
