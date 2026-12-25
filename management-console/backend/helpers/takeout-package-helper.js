// Takeout packages that forgetting an account deletes or invalidates (V52,
// epic #1296, #1304), and the account's takeout imports (V62, #1461).
//
// ethicapp builds a teacher's takeout package in the background and stores it
// under the protected uploads volume as takeouts/<user_id>/<request_id>.zip.
// A package holds the teacher's own cases and designs, and the teacher's
// activities, with their participants' names, pseudonym numbers, responses
// and chat messages. What it may hold of another teacher depends on its
// format:
//
// - ethicapp-takeout/v2 (ethicapp #1332), written since design documents
//   v2: a design document holds content only, with no metainfo, and its
//   envelope names the design's author and a copy's source author by name,
//   never by email (ethicapp's services/takeout/content-designs.js). Case
//   envelopes and representations name authors without their emails. Names
//   are attribution, which forgetting keeps (decision of 2026-10-29), so a v2
//   package holds no other teacher's email.
// - ethicapp-takeout/v1, written before: a design's metainfo.email went out
//   only when it was the teacher's own address (ethicapp #1342), but
//   packages built before that may hold another author's metainfo.email, in
//   a copy of another teacher's design, and older ones also a case author's
//   email at associatedCase.authorEmail. Packages last 7 days, so a v1
//   package built before the release that brings v2 stays downloadable for
//   up to 7 days after it.
//
// The expiry below does not tell the formats apart: it expires every package
// that may hold the account, through the account's participation in
// activities or through an author email that forgetting erases
// (helpers/teacher-materials-helper.js). For v2 packages the second reason
// is conservative; it keeps the v1 packages still downloadable covered.
// Forgetting an account must leave none of its data downloadable, so, inside
// the forgetting transaction:
//
// - the account's own requests are deleted;
// - every other teacher's request whose package may hold the account is
//   marked `expired`: the teachers whose activities the account took part in
//   and, when a teacher is forgotten, the teachers whose cases or designs
//   carried an author email that was erased. Requests still `requested` or
//   `processing` are expired too: the build in progress then fails to record
//   its package (markDone only succeeds while the request is in progress) and
//   ethicapp deletes the file it wrote;
// - the files of both are queued in upload_deletion_requests, for ethicapp
//   to delete in the background. Their file_path is cleared, so ethicapp's
//   retention sweep leaves them to that queue.
//
// The account's takeout imports (V62, ethicapp #1461) are deleted in the same
// step, and the packages they still name are queued for deletion. An
// import's package is the teacher's own upload: no other teacher's import
// holds the account. An import being processed when the account is
// forgotten finds its row gone at its next progress write and stops; its
// writes take a share lock on the account, which this transaction holds, and
// write nothing for an anonymized account.
//
// Expired rather than deleted: the teacher's profile reads the latest
// request, and an expired one tells the teacher that the package is gone and
// a new one can be asked for. Deleting it would show an older request, or
// none, as if nothing had happened.
//
// The forgetting takes a SHARE ROW EXCLUSIVE lock on takeout_requests before
// it reads or changes any request, held until it commits. A request recorded
// meanwhile, or a build's markDone, waits for the commit, so no request
// committed after the forgetting's update can be built from the data it is
// replacing. Recording a request and recording a build are single short
// statements, and forgettings are rare, so the wait is short.

import { isValidUploadRelativePath } from './upload-deletion-helper.js';

const TAKEOUT_PACKAGE_PATH_PATTERN =
  /^takeouts\/[1-9][0-9]{0,9}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.zip$/;

const TAKEOUT_IMPORT_PACKAGE_PATH_PATTERN =
  /^takeout-imports\/[1-9][0-9]{0,9}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.zip$/;

export const LOCK_TAKEOUT_REQUESTS_SQL = 'LOCK TABLE takeout_requests IN SHARE ROW EXCLUSIVE MODE';

// The teachers of the sessions the account took part in: those it joined,
// was placed in a group of, wrote a response or a chat message in, or that
// AI service work of the account belongs to, as the activity documents of a
// package find their participants (ethicapp/backend/services/takeout/
// activity-queries.js, PARTICIPANTS_SQL). Responses and chat messages are
// read from the generic model (V56, #1370): a response through its item
// instance's session, a message through its room's. The account's own
// sessions are left out: their teacher is the account.
export const PARTICIPATION_TAKEOUT_OWNERS_SQL = `
  WITH account_sessions AS (
      SELECT su.sesid AS session_id
      FROM sesusers AS su
      WHERE su.uid = $1
      UNION
      SELECT st.sesid
      FROM teamusers AS tu
      JOIN teams AS t ON t.id = tu.tmid
      JOIN stages AS st ON st.id = t.stageid
      WHERE tu.uid = $1
      UNION
      SELECT item.session_id
      FROM responses AS response
      JOIN item_instances AS item ON item.id = response.item_instance_id
      WHERE response.user_id = $1
      UNION
      SELECT room.session_id
      FROM chat_messages AS message
      JOIN chat_rooms AS room ON room.id = message.chat_room_id
      WHERE message.user_id = $1
      UNION
      SELECT job.session_id
      FROM external_service_jobs AS job
      WHERE job.user_id = $1
      UNION
      SELECT result.session_id
      FROM external_service_results AS result
      WHERE result.user_id = $1
  )
  SELECT DISTINCT s.creator AS owner_id
  FROM account_sessions AS account_session
  JOIN sessions AS s ON s.id = account_session.session_id
  WHERE s.creator IS NOT NULL
    AND s.creator <> $1
  ORDER BY s.creator
`;

export const DELETE_ACCOUNT_TAKEOUTS_SQL = `
  DELETE FROM takeout_requests
  WHERE user_id = $1
  RETURNING id, file_path
`;

export const DELETE_ACCOUNT_TAKEOUT_IMPORTS_SQL = `
  DELETE FROM takeout_imports
  WHERE user_id = $1
  RETURNING id, file_path
`;

// Requests in progress or ready become expired, and expired ones whose file
// is still to be deleted keep their status; all of them lose file_path. The
// CTE reads the paths before the update clears them.
export const EXPIRE_TAKEOUT_PACKAGES_SQL = `
  WITH target AS (
      SELECT id, file_path
      FROM takeout_requests
      WHERE user_id = ANY($1::integer[])
        AND (
            status IN ('requested', 'processing', 'ready')
            OR (status = 'expired' AND file_path IS NOT NULL)
        )
  )
  UPDATE takeout_requests AS request
  SET status = 'expired',
      file_path = NULL
  FROM target
  WHERE request.id = target.id
  RETURNING request.id, request.user_id, target.file_path
`;

export function isTakeoutPackagePath(relativePath) {
  return typeof relativePath === 'string' &&
    TAKEOUT_PACKAGE_PATH_PATTERN.test(relativePath) &&
    isValidUploadRelativePath(relativePath);
}

export function isTakeoutImportPackagePath(relativePath) {
  return typeof relativePath === 'string' &&
    TAKEOUT_IMPORT_PACKAGE_PATH_PATTERN.test(relativePath) &&
    isValidUploadRelativePath(relativePath);
}

// The deletions of the package files of `rows`, which carry a file_path that
// `isPackagePath` accepts.
function packageFileEntries(rows, isPackagePath = isTakeoutPackagePath) {
  return rows
    .map((row) => row.file_path)
    .filter((filePath) => filePath !== null && filePath !== undefined)
    .map((filePath) => {
      if (!isPackagePath(filePath)) {
        throw new TypeError(`Invalid takeout package path: ${filePath}`);
      }
      return { path: filePath, recursive: false };
    });
}

// Positive integer ids, without duplicates or `excludedId`, in ascending order.
export function normalizeOwnerIds(ids, excludedId) {
  const unique = new Set();
  for (const id of ids ?? []) {
    const normalized = Number(id);
    if (Number.isSafeInteger(normalized) && normalized > 0 && normalized !== Number(excludedId)) {
      unique.add(normalized);
    }
  }
  return [...unique].sort((left, right) => left - right);
}

/**
 * The teachers whose takeout packages may hold the account because it took
 * part in their activities (see PARTICIPATION_TAKEOUT_OWNERS_SQL).
 * @param {{ query: Function }} client
 * @param {number} userId
 * @returns {Promise<number[]>}
 */
export async function selectParticipationTakeoutOwners(client, userId) {
  const result = await client.query(PARTICIPATION_TAKEOUT_OWNERS_SQL, [userId]);
  return normalizeOwnerIds(result.rows.map((row) => row.owner_id), userId);
}

/**
 * Deletes the account's takeout requests and imports, and expires the
 * requests of the teachers whose packages may hold the account, inside the
 * caller's transaction. The caller records `fileEntries` in
 * upload_deletion_requests.
 * @param {{ query: Function }} client
 * @param {number} userId - The account being forgotten.
 * @param {Object} [options]
 * @param {number[]} [options.ownerIds] - The teachers whose packages may hold
 *     the account, when the caller found them (forgetting a teacher finds
 *     them before transferring the teacher's activities). Without it, they
 *     are read with selectParticipationTakeoutOwners.
 * @returns {Promise<{ deletedRequests: number, deletedImports: number,
 *     invalidatedRequests: number, ownerIds: number[],
 *     fileEntries: { path: string, recursive: boolean }[] }>}
 */
export async function handleAccountTakeouts(client, userId, { ownerIds = null } = {}) {
  await client.query(LOCK_TAKEOUT_REQUESTS_SQL);

  const deleted = await client.query(DELETE_ACCOUNT_TAKEOUTS_SQL, [userId]);
  const deletedImports = await client.query(DELETE_ACCOUNT_TAKEOUT_IMPORTS_SQL, [userId]);
  const owners = ownerIds === null || ownerIds === undefined
    ? await selectParticipationTakeoutOwners(client, userId)
    : normalizeOwnerIds(ownerIds, userId);
  const invalidated = owners.length > 0
    ? await client.query(EXPIRE_TAKEOUT_PACKAGES_SQL, [owners])
    : { rows: [] };

  return {
    deletedRequests: deleted.rows.length,
    deletedImports: deletedImports.rows.length,
    invalidatedRequests: invalidated.rows.length,
    ownerIds: owners,
    fileEntries: [
      ...packageFileEntries(deleted.rows),
      ...packageFileEntries(deletedImports.rows, isTakeoutImportPackagePath),
      ...packageFileEntries(invalidated.rows)
    ]
  };
}
