import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ADMIN_AUDIT_ACTIONS,
  ADMIN_AUDIT_OUTCOMES,
  buildAdminAuditEventParams,
  recordAdminAuditEvent,
  recordAdminAuditEventBestEffort
} from '../admin-audit.service.js';

function createExecutor({ fail = false } = {}) {
  const calls = [];

  return {
    calls,
    async query(text, params) {
      calls.push({ text, params });
      if (fail) {
        throw new Error('connection lost');
      }
      return { rows: [{ id: '41', occurred_at: '2026-10-29T12:00:00.000Z' }] };
    }
  };
}

const validEvent = Object.freeze({
  adminUserId: 7,
  action: ADMIN_AUDIT_ACTIONS.accountConfirm,
  targetUserId: 22,
  outcome: ADMIN_AUDIT_OUTCOMES.succeeded
});

describe('admin audit events', () => {
  it('builds the INSERT parameters of a valid event', () => {
    assert.deepEqual(buildAdminAuditEventParams(validEvent), [7, 'account.confirm', 22, 'succeeded', null, null]);
    assert.deepEqual(
      buildAdminAuditEventParams({
        ...validEvent,
        adminUserId: '7',
        targetUserId: '22',
        outcome: ADMIN_AUDIT_OUTCOMES.refused,
        reasonCode: 'ACCOUNT_NOT_PENDING'
      }),
      [7, 'account.confirm', 22, 'refused', 'ACCOUNT_NOT_PENDING', null]
    );
  });

  it('records the role of the target account when given (V32)', () => {
    assert.deepEqual(
      buildAdminAuditEventParams({ ...validEvent, action: ADMIN_AUDIT_ACTIONS.accountForget, targetRole: 'P' }),
      [7, 'account.forget', 22, 'succeeded', null, 'P']
    );
    for (const targetRole of ['A', 'S']) {
      assert.equal(buildAdminAuditEventParams({ ...validEvent, targetRole })[5], targetRole);
    }
  });

  it('accepts an event without a target account', () => {
    assert.deepEqual(
      buildAdminAuditEventParams({ ...validEvent, targetUserId: undefined }),
      [7, 'account.confirm', null, 'succeeded', null, null]
    );
  });

  it('records the installation text an event is about (V49)', () => {
    const textEvent = {
      adminUserId: 7,
      action: ADMIN_AUDIT_ACTIONS.institutionTextPublish,
      outcome: ADMIN_AUDIT_OUTCOMES.succeeded,
      textTarget: { documentKey: 'sign-up-notice', locale: 'es_CL', version: 3 }
    };

    assert.deepEqual(
      buildAdminAuditEventParams(textEvent),
      [7, 'institution_text.publish', null, 'succeeded', null, null, 'sign-up-notice', 'es_CL', 3]
    );
    assert.equal(
      buildAdminAuditEventParams({ ...textEvent, action: ADMIN_AUDIT_ACTIONS.institutionTextReset })[1],
      'institution_text.reset'
    );

    for (const textTarget of [
      { documentKey: 'imprint', locale: 'es_CL', version: 1 },
      { documentKey: 'privacy', locale: 'es_ES', version: 1 },
      { documentKey: 'privacy', locale: 'es_CL', version: 0 },
      { documentKey: 'privacy', locale: 'es_CL', version: '2' },
      { documentKey: 'privacy', locale: 'es_CL' },
      'privacy'
    ]) {
      assert.throws(() => buildAdminAuditEventParams({ ...textEvent, textTarget }), TypeError, JSON.stringify(textTarget));
    }
  });

  it('inserts the text target columns only for an event that names a text', async () => {
    const executor = createExecutor();

    await recordAdminAuditEvent(executor, {
      adminUserId: 7,
      action: ADMIN_AUDIT_ACTIONS.institutionTextReset,
      outcome: ADMIN_AUDIT_OUTCOMES.refused,
      reasonCode: 'VERSION_CONFLICT',
      textTarget: { documentKey: 'privacy', locale: 'en_US', version: 5 }
    });

    assert.match(
      executor.calls[0].text,
      /\(admin_user_id, action, target_user_id, outcome, reason_code, target_role, target_document_key, target_locale, target_text_version\)/
    );
    assert.match(executor.calls[0].text, /VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8, \$9\)/);
    assert.deepEqual(
      executor.calls[0].params,
      [7, 'institution_text.reset', null, 'refused', 'VERSION_CONFLICT', null, 'privacy', 'en_US', 5]
    );
  });

  it('rejects malformed events before anything is written', () => {
    const invalidEvents = [
      { ...validEvent, adminUserId: undefined },
      { ...validEvent, adminUserId: 0 },
      { ...validEvent, targetUserId: -3 },
      { ...validEvent, targetUserId: 'abc' },
      { ...validEvent, action: 'account.rename' },
      { ...validEvent, outcome: 'done' },
      { ...validEvent, reasonCode: 'pat@example.com' },
      { ...validEvent, reasonCode: 'Account not pending' },
      { ...validEvent, reasonCode: 'A'.repeat(65) },
      { ...validEvent, targetRole: 'teacher' },
      { ...validEvent, targetRole: 'X' }
    ];

    for (const event of invalidEvents) {
      assert.throws(() => buildAdminAuditEventParams(event), TypeError, JSON.stringify(event));
    }
  });

  it('inserts the event through the given executor and returns its id', async () => {
    const executor = createExecutor();

    const recorded = await recordAdminAuditEvent(executor, {
      ...validEvent,
      outcome: ADMIN_AUDIT_OUTCOMES.refused,
      reasonCode: 'ACCOUNT_NOT_PENDING'
    });

    assert.deepEqual(recorded, { id: 41, occurredAt: '2026-10-29T12:00:00.000Z' });
    assert.equal(executor.calls.length, 1);
    assert.match(executor.calls[0].text, /INSERT INTO admin_audit_events/);
    assert.match(executor.calls[0].text, /\(admin_user_id, action, target_user_id, outcome, reason_code, target_role\)/);
    assert.deepEqual(executor.calls[0].params, [7, 'account.confirm', 22, 'refused', 'ACCOUNT_NOT_PENDING', null]);
  });

  it('does not query for an invalid event', async () => {
    const executor = createExecutor();

    await assert.rejects(
      recordAdminAuditEvent(executor, { ...validEvent, outcome: 'unknown' }),
      TypeError
    );
    assert.equal(executor.calls.length, 0);
  });

  it('records best effort without throwing when the write fails', async () => {
    const executor = createExecutor({ fail: true });
    const logged = [];
    const logger = { error: (...args) => logged.push(args) };

    const recorded = await recordAdminAuditEventBestEffort(executor, {
      ...validEvent,
      outcome: ADMIN_AUDIT_OUTCOMES.failed,
      reasonCode: 'UNEXPECTED_ERROR'
    }, logger);

    assert.equal(recorded, null);
    assert.equal(logged.length, 1);
    assert.deepEqual(logged[0][1], {
      action: 'account.confirm',
      outcome: 'failed',
      error: 'connection lost'
    });
  });
});
