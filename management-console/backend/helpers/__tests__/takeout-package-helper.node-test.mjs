import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  DELETE_ACCOUNT_TAKEOUT_IMPORTS_SQL,
  DELETE_ACCOUNT_TAKEOUTS_SQL,
  EXPIRE_TAKEOUT_PACKAGES_SQL,
  LOCK_TAKEOUT_REQUESTS_SQL,
  PARTICIPATION_TAKEOUT_OWNERS_SQL,
  handleAccountTakeouts,
  isTakeoutImportPackagePath,
  isTakeoutPackagePath,
  normalizeOwnerIds,
  selectParticipationTakeoutOwners
} from '../takeout-package-helper.js';

// The takeout packages forgetting an account deletes or invalidates (#1304),
// with a fake client. The SQL runs against PostgreSQL in
// services/__tests__/account-forgetting-takeout.integration-test.mjs.

const PACKAGE = '0b5a1c9e-1111-4a2b-8c3d-000000000001';
const OTHER_PACKAGE = '0b5a1c9e-1111-4a2b-8c3d-000000000002';

function fakeClient({ deleted = [], imports = [], owners = [], invalidated = [] } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql === DELETE_ACCOUNT_TAKEOUTS_SQL) {
        return { rows: deleted };
      }
      if (sql === DELETE_ACCOUNT_TAKEOUT_IMPORTS_SQL) {
        return { rows: imports };
      }
      if (sql === PARTICIPATION_TAKEOUT_OWNERS_SQL) {
        return { rows: owners.map((id) => ({ owner_id: id })) };
      }
      if (sql === EXPIRE_TAKEOUT_PACKAGES_SQL) {
        return { rows: invalidated };
      }
      return { rows: [] };
    }
  };
}

function statements(client) {
  return client.calls.map((call) => {
    switch (call.sql) {
      case LOCK_TAKEOUT_REQUESTS_SQL: return 'LOCK';
      case DELETE_ACCOUNT_TAKEOUTS_SQL: return 'DELETE own';
      case DELETE_ACCOUNT_TAKEOUT_IMPORTS_SQL: return 'DELETE imports';
      case PARTICIPATION_TAKEOUT_OWNERS_SQL: return 'SELECT owners';
      case EXPIRE_TAKEOUT_PACKAGES_SQL: return 'EXPIRE';
      default: return call.sql;
    }
  });
}

describe('handleAccountTakeouts', () => {
  it('locks the requests, deletes the account\'s own and expires the packages of the teachers it took part with', async () => {
    const client = fakeClient({
      deleted: [
        { id: PACKAGE, file_path: `takeouts/5/${PACKAGE}.zip` },
        { id: OTHER_PACKAGE, file_path: null }
      ],
      // The account's imports (#1461): one still holds its package.
      imports: [
        { id: PACKAGE, file_path: `takeout-imports/5/${PACKAGE}.zip` },
        { id: OTHER_PACKAGE, file_path: null }
      ],
      owners: [9, 7],
      invalidated: [
        { id: 'a', user_id: 7, file_path: `takeouts/7/${OTHER_PACKAGE}.zip` },
        { id: 'b', user_id: 9, file_path: null }
      ]
    });

    const result = await handleAccountTakeouts(client, 5);

    assert.deepEqual(statements(client), ['LOCK', 'DELETE own', 'DELETE imports', 'SELECT owners', 'EXPIRE']);
    assert.match(LOCK_TAKEOUT_REQUESTS_SQL, /SHARE ROW EXCLUSIVE/);
    assert.deepEqual(client.calls[1].params, [5]);
    assert.deepEqual(client.calls[2].params, [5]);
    assert.deepEqual(client.calls[3].params, [5]);
    assert.deepEqual(client.calls[4].params, [[7, 9]]);
    assert.deepEqual(result, {
      deletedRequests: 2,
      deletedImports: 2,
      invalidatedRequests: 2,
      ownerIds: [7, 9],
      fileEntries: [
        { path: `takeouts/5/${PACKAGE}.zip`, recursive: false },
        { path: `takeout-imports/5/${PACKAGE}.zip`, recursive: false },
        { path: `takeouts/7/${OTHER_PACKAGE}.zip`, recursive: false }
      ]
    });
  });

  it('uses the owners the caller found, without the account itself, and reads none', async () => {
    const client = fakeClient();

    const result = await handleAccountTakeouts(client, 5, { ownerIds: [12, '5', 12, 3, null, 0, 'x'] });

    assert.deepEqual(statements(client), ['LOCK', 'DELETE own', 'DELETE imports', 'EXPIRE']);
    assert.deepEqual(client.calls[3].params, [[3, 12]]);
    assert.deepEqual(result.ownerIds, [3, 12]);
  });

  it('expires nothing when no other teacher\'s package may hold the account', async () => {
    const client = fakeClient();

    const result = await handleAccountTakeouts(client, 5, { ownerIds: [] });

    assert.deepEqual(statements(client), ['LOCK', 'DELETE own', 'DELETE imports']);
    assert.deepEqual(result, {
      deletedRequests: 0, deletedImports: 0, invalidatedRequests: 0, ownerIds: [], fileEntries: []
    });
  });

  it('refuses a stored path that is not a takeout package', async () => {
    const client = fakeClient({ deleted: [{ id: PACKAGE, file_path: 'cases/12/case.pdf' }] });

    await assert.rejects(handleAccountTakeouts(client, 5, { ownerIds: [] }), /Invalid takeout package path/);
  });

  it('refuses an import path that is not an uploaded package, and an export path among imports (#1461)', async () => {
    for (const filePath of ['cases/12/case.pdf', `takeouts/5/${PACKAGE}.zip`]) {
      const client = fakeClient({ imports: [{ id: PACKAGE, file_path: filePath }] });
      await assert.rejects(handleAccountTakeouts(client, 5, { ownerIds: [] }), /Invalid takeout package path/);
    }
  });
});

describe('takeout package paths and owners', () => {
  it('accepts the package form only', () => {
    assert.equal(isTakeoutPackagePath(`takeouts/5/${PACKAGE}.zip`), true);
    for (const candidate of [
      'takeouts/5',
      `takeouts/05/${PACKAGE}.zip`,
      `takeouts/5/${PACKAGE}.zip.partial`,
      `takeouts/5/${PACKAGE.toUpperCase()}.zip`,
      `takeouts/5/../${PACKAGE}.zip`,
      `cases/5/${PACKAGE}.zip`,
      null
    ]) {
      assert.equal(isTakeoutPackagePath(candidate), false, String(candidate));
    }
  });

  it('accepts the uploaded import package form only (#1461)', () => {
    assert.equal(isTakeoutImportPackagePath(`takeout-imports/5/${PACKAGE}.zip`), true);
    for (const candidate of [
      'takeout-imports/5',
      `takeout-imports/05/${PACKAGE}.zip`,
      `takeout-imports/5/${PACKAGE}.zip.partial`,
      `takeout-imports/5/${PACKAGE.toUpperCase()}.zip`,
      `takeout-imports/5/../${PACKAGE}.zip`,
      `takeouts/5/${PACKAGE}.zip`,
      null
    ]) {
      assert.equal(isTakeoutImportPackagePath(candidate), false, String(candidate));
    }
  });

  it('normalizes owner ids', () => {
    assert.deepEqual(normalizeOwnerIds([4, '2', 4, -1, 2.5, undefined, 8], 8), [2, 4]);
    assert.deepEqual(normalizeOwnerIds(null, 1), []);
  });

  it('reads the teachers of the account\'s sessions, except its own', async () => {
    const client = fakeClient({ owners: [7, 5, 7] });

    assert.deepEqual(await selectParticipationTakeoutOwners(client, 5), [7]);
    assert.match(PARTICIPATION_TAKEOUT_OWNERS_SQL, /s\.creator <> \$1/);
    for (const table of [
      'sesusers', 'teamusers', 'responses', 'chat_messages', 'external_service_jobs', 'external_service_results'
    ]) {
      assert.match(PARTICIPATION_TAKEOUT_OWNERS_SQL, new RegExp(`FROM ${table} AS`), table);
    }
    // The per-type tables V57 dropped are not read any more (#1380).
    assert.doesNotMatch(PARTICIPATION_TAKEOUT_OWNERS_SQL, /differential|actor_selection|FROM chat AS/);
    // The generic model reaches the session through the item instance and the room (#1370).
    assert.match(PARTICIPATION_TAKEOUT_OWNERS_SQL, /SELECT item\.session_id\s+FROM responses AS response\s+JOIN item_instances AS item/);
    assert.match(PARTICIPATION_TAKEOUT_OWNERS_SQL, /SELECT room\.session_id\s+FROM chat_messages AS message\s+JOIN chat_rooms AS room/);
  });
});
