import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  INSTALLATION_TEXT_ERRORS,
  InstallationTextError,
  MAX_CHANGE_REASON_LENGTH,
  MAX_CONTENT_LENGTH,
  characterCount,
  createInstallationTextsStore,
  isConcurrentChange,
  parsePublishInput,
  parseResetInput,
  parseTextTarget
} from '../installation-texts.service.js';

const PUBLISHED_AT = '2026-12-05T10:42:00.000Z';

function summarize(text) {
  const normalized = text.replace(/\s+/g, ' ').trim();

  if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(normalized) || normalized.includes('SAVEPOINT')) {
    return normalized;
  }
  if (normalized.startsWith('SELECT version, content')) {
    return 'SELECT current';
  }
  if (normalized.startsWith('INSERT INTO institution_text_versions')) {
    return 'INSERT version';
  }
  if (normalized.startsWith('INSERT INTO admin_audit_events')) {
    return 'INSERT audit';
  }
  if (normalized.startsWith('SELECT DISTINCT ON')) {
    return 'SELECT list';
  }
  if (normalized.startsWith('SELECT v.id')) {
    return 'SELECT history';
  }
  return normalized;
}

// A pool over an in-memory current row. `insertError` makes the version
// INSERT fail with that error; `failOn` makes the named step fail
// unexpectedly. Statements on the dedicated client and on the pool are
// recorded apart.
function createFakePool({ current = null, insertError = null, failOn = null, listRows = [], historyRows = [] } = {}) {
  const clientCalls = [];
  const poolCalls = [];
  let released = 0;

  function answer(text, params, calls) {
    const step = summarize(text);
    calls.push({ step, params });

    if (step === failOn) {
      throw Object.assign(new Error('connection lost'), { code: '08006' });
    }
    if (step === 'SELECT current') {
      return { rows: current ? [current] : [] };
    }
    if (step === 'INSERT version') {
      if (insertError) {
        throw insertError;
      }
      return { rows: [{ id: '9', version: params[3] }] };
    }
    if (step === 'INSERT audit') {
      return { rows: [{ id: '1', occurred_at: PUBLISHED_AT }] };
    }
    if (step === 'SELECT list') {
      return { rows: listRows };
    }
    if (step === 'SELECT history') {
      return { rows: historyRows };
    }
    return { rows: [] };
  }

  return {
    clientCalls,
    poolCalls,
    get released() {
      return released;
    },
    async connect() {
      return {
        query: async (text, params) => answer(text, params, clientCalls),
        release: () => {
          released += 1;
        }
      };
    },
    async query(text, params) {
      return answer(text, params, poolCalls);
    }
  };
}

const silentLogger = { error: () => {} };

function auditParams(calls) {
  return calls.filter((call) => call.step === 'INSERT audit').map((call) => call.params);
}

function steps(calls) {
  return calls.map((call) => call.step);
}

const PUBLISH = Object.freeze({
  adminUserId: 7,
  documentKey: 'privacy',
  locale: 'es_CL',
  content: '## Datos\n\nTexto nuevo.',
  changeReason: 'Contacto actualizado',
  expectedVersion: 3
});

describe('installation texts input', () => {
  it('accepts the four documents in the two locales only', () => {
    for (const documentKey of ['privacy', 'terms', 'cookie-notice', 'sign-up-notice']) {
      for (const locale of ['es_CL', 'en_US']) {
        assert.deepEqual(parseTextTarget(documentKey, locale), { documentKey, locale });
      }
    }
    for (const [documentKey, locale] of [['imprint', 'es_CL'], ['privacy', 'es_ES'], ['PRIVACY', 'es_CL'], ['privacy', 'es']]) {
      assert.throws(
        () => parseTextTarget(documentKey, locale),
        (error) => error instanceof InstallationTextError && error.status === 404 && error.code === 'UNKNOWN_DOCUMENT'
      );
    }
  });

  it('keeps the content as written and stores an empty reason as NULL', () => {
    assert.deepEqual(
      parsePublishInput({ content: '  # Title\n\nText  ', changeReason: '  Fix contact  ', expectedVersion: 0 }),
      { content: '  # Title\n\nText  ', changeReason: 'Fix contact', expectedVersion: 0, requiresAcceptance: true }
    );
    for (const changeReason of [undefined, null, '', '   \n ']) {
      assert.equal(parsePublishInput({ content: 'Text', changeReason, expectedVersion: 2 }).changeReason, null);
    }
  });

  it('counts the limits in characters, as the database does', () => {
    assert.equal(characterCount('a😀b'), 3);
    const atLimit = '😀'.repeat(MAX_CONTENT_LENGTH);
    assert.equal(parsePublishInput({ content: atLimit, expectedVersion: 0 }).content, atLimit);
    assert.equal(
      parsePublishInput({ content: 'x', changeReason: 'é'.repeat(MAX_CHANGE_REASON_LENGTH), expectedVersion: 0 }).changeReason.length,
      MAX_CHANGE_REASON_LENGTH
    );
  });

  it('refuses invalid publications with a code', () => {
    const cases = [
      [{ content: 5, expectedVersion: 0 }, INSTALLATION_TEXT_ERRORS.invalidContent],
      [{ expectedVersion: 0 }, INSTALLATION_TEXT_ERRORS.invalidContent],
      [{ content: '', expectedVersion: 0 }, INSTALLATION_TEXT_ERRORS.emptyContent],
      [{ content: ' \n\t ', expectedVersion: 0 }, INSTALLATION_TEXT_ERRORS.emptyContent],
      [{ content: 'x'.repeat(MAX_CONTENT_LENGTH + 1), expectedVersion: 0 }, INSTALLATION_TEXT_ERRORS.contentTooLong],
      [{ content: 'x', changeReason: 12, expectedVersion: 0 }, INSTALLATION_TEXT_ERRORS.invalidChangeReason],
      [{ content: 'x', changeReason: 'r'.repeat(MAX_CHANGE_REASON_LENGTH + 1), expectedVersion: 0 }, INSTALLATION_TEXT_ERRORS.changeReasonTooLong],
      [{ content: 'x' }, INSTALLATION_TEXT_ERRORS.invalidExpectedVersion],
      [{ content: 'x', expectedVersion: -1 }, INSTALLATION_TEXT_ERRORS.invalidExpectedVersion],
      [{ content: 'x', expectedVersion: 1.5 }, INSTALLATION_TEXT_ERRORS.invalidExpectedVersion],
      [{ content: 'x', expectedVersion: '3' }, INSTALLATION_TEXT_ERRORS.invalidExpectedVersion]
    ];

    for (const [body, code] of cases) {
      assert.throws(
        () => parsePublishInput(body),
        (error) => error instanceof InstallationTextError && error.status === 400 && error.code === code,
        JSON.stringify(body).slice(0, 80)
      );
    }
    assert.deepEqual(parseResetInput({ expectedVersion: 4 }), { expectedVersion: 4, requiresAcceptance: true });
    // #1250: a minor change asks nobody to accept it again.
    assert.deepEqual(parseResetInput({ expectedVersion: 4, requiresAcceptance: false }), { expectedVersion: 4, requiresAcceptance: false });
    assert.equal(parsePublishInput({ content: 'x', expectedVersion: 0, requiresAcceptance: false }).requiresAcceptance, false);
    for (const value of ['false', 0, null]) {
      assert.throws(() => parsePublishInput({ content: 'x', expectedVersion: 0, requiresAcceptance: value }), { code: INSTALLATION_TEXT_ERRORS.invalidRequiresAcceptance });
      assert.throws(() => parseResetInput({ expectedVersion: 0, requiresAcceptance: value }), { code: INSTALLATION_TEXT_ERRORS.invalidRequiresAcceptance });
    }
    assert.throws(() => parseResetInput({}), { code: INSTALLATION_TEXT_ERRORS.invalidExpectedVersion });
    assert.throws(() => parseResetInput(null), { code: INSTALLATION_TEXT_ERRORS.invalidExpectedVersion });
  });

  it('recognizes the errors of two administrators writing at once', () => {
    assert.equal(isConcurrentChange({ code: '23505', constraint: 'institution_text_versions_version_key' }), true);
    assert.equal(isConcurrentChange({ code: '23514' }), true);
    assert.equal(isConcurrentChange({ code: '23505', constraint: 'other_key' }), false);
    assert.equal(isConcurrentChange({ code: '23514', constraint: 'institution_text_versions_content_check' }), false);
    assert.equal(isConcurrentChange(new Error('boom')), false);
  });
});

describe('installation texts store', () => {
  it('lists every document and locale, with the latest row of each', async () => {
    const pool = createFakePool({
      listRows: [
        {
          document_key: 'privacy',
          locale: 'es_CL',
          version: 3,
          has_content: true,
          published_at: PUBLISHED_AT,
          published_by: 7,
          publisher_firstname: 'Ana',
          publisher_lastname: 'Rojas',
          publisher_mail: 'ana@example.org'
        },
        {
          document_key: 'terms',
          locale: 'en_US',
          version: 2,
          has_content: false,
          published_at: PUBLISHED_AT,
          published_by: 99,
          publisher_firstname: null,
          publisher_lastname: null,
          publisher_mail: null
        }
      ]
    });

    const documents = await createInstallationTextsStore({ pool }).listDocuments();

    assert.deepEqual(documents.map((document) => `${document.documentKey}:${document.locale}`), [
      'privacy:es_CL', 'privacy:en_US',
      'sign-up-notice:es_CL', 'sign-up-notice:en_US',
      'terms:es_CL', 'terms:en_US',
      'cookie-notice:es_CL', 'cookie-notice:en_US'
    ]);
    assert.deepEqual(documents[0], {
      documentKey: 'privacy',
      locale: 'es_CL',
      source: 'installation',
      version: 3,
      publishedAt: PUBLISHED_AT,
      publishedBy: { id: 7, name: 'Ana Rojas' }
    });
    assert.deepEqual(documents[1], {
      documentKey: 'privacy', locale: 'en_US', source: 'bundled', version: null, publishedAt: null, publishedBy: null
    });
    // A return to the bundled text, by an account that no longer exists.
    assert.deepEqual(documents[5], {
      documentKey: 'terms',
      locale: 'en_US',
      source: 'bundled',
      version: 2,
      publishedAt: PUBLISHED_AT,
      publishedBy: { id: 99, name: null }
    });
    assert.deepEqual(pool.poolCalls[0].params, [1]);
  });

  it('reads a document with its history, newest first', async () => {
    const row = (version, content, extra = {}) => ({
      id: String(version * 10),
      version,
      content,
      change_reason: null,
      published_at: PUBLISHED_AT,
      published_by: 7,
      publisher_firstname: '',
      publisher_lastname: '',
      publisher_mail: 'admin@example.org',
      ...extra
    });
    const pool = createFakePool({
      historyRows: [row(3, null), row(2, 'Second', { change_reason: 'Typo' }), row(1, 'First')]
    });

    const document = await createInstallationTextsStore({ pool }).getDocument({ documentKey: 'terms', locale: 'en_US' });

    assert.equal(document.source, 'bundled');
    assert.equal(document.currentVersion, 3);
    assert.deepEqual(document.versions.map((version) => [version.version, version.kind]), [[3, 'bundled'], [2, 'text'], [1, 'text']]);
    assert.deepEqual(document.versions[1], {
      id: 20,
      version: 2,
      kind: 'text',
      content: 'Second',
      changeReason: 'Typo',
      requiresAcceptance: true,
      publishedAt: PUBLISHED_AT,
      publishedBy: { id: 7, name: 'admin@example.org' }
    });
    assert.deepEqual(pool.poolCalls[0].params, [1, 'terms', 'en_US']);

    const empty = await createInstallationTextsStore({ pool: createFakePool() })
      .getDocument({ documentKey: 'privacy', locale: 'es_CL' });
    assert.deepEqual(empty, { documentKey: 'privacy', locale: 'es_CL', source: 'bundled', currentVersion: 0, versions: [] });
  });

  it('publishes the next version and records it in the same transaction, without the text', async () => {
    const pool = createFakePool({ current: { version: 3, content: 'Old text' } });

    const result = await createInstallationTextsStore({ pool, logger: silentLogger }).publishVersion(PUBLISH);

    assert.equal(result.version, 4);
    assert.equal(result.document.documentKey, 'privacy');
    assert.deepEqual(steps(pool.clientCalls), [
      'BEGIN',
      'SELECT current',
      'SAVEPOINT insert_text_version',
      'INSERT version',
      'INSERT audit',
      'COMMIT'
    ]);
    const insert = pool.clientCalls.find((call) => call.step === 'INSERT version');
    assert.deepEqual(insert.params, [1, 'privacy', 'es_CL', 4, PUBLISH.content, 'Contacto actualizado', 7, true, null]);
    assert.deepEqual(auditParams(pool.clientCalls), [
      [7, 'institution_text.publish', null, 'succeeded', null, null, 'privacy', 'es_CL', 4]
    ]);
    for (const params of auditParams(pool.clientCalls)) {
      assert.ok(!params.includes(PUBLISH.content) && !params.includes(PUBLISH.changeReason));
    }
    assert.equal(pool.released, 1);
  });

  it('publishes version 1 of a document that only had the bundled text', async () => {
    const pool = createFakePool();

    const result = await createInstallationTextsStore({ pool }).publishVersion({ ...PUBLISH, expectedVersion: 0 });

    assert.equal(result.version, 1);
    assert.equal(pool.clientCalls.find((call) => call.step === 'INSERT version').params[3], 1);
  });

  it('refuses a publication based on an older version, and records the refusal', async () => {
    const pool = createFakePool({ current: { version: 4, content: 'Someone else' } });

    await assert.rejects(
      createInstallationTextsStore({ pool }).publishVersion(PUBLISH),
      (error) => error.code === 'VERSION_CONFLICT' && error.status === 409 && error.details.currentVersion === 4
    );
    assert.equal(pool.clientCalls.some((call) => call.step === 'INSERT version'), false);
    assert.deepEqual(auditParams(pool.clientCalls), [
      [7, 'institution_text.publish', null, 'refused', 'VERSION_CONFLICT', null, 'privacy', 'es_CL', 4]
    ]);
    assert.equal(steps(pool.clientCalls).at(-1), 'COMMIT');
  });

  it('treats a version taken while publishing as a conflict', async () => {
    for (const insertError of [
      Object.assign(new Error('duplicate key'), { code: '23505', constraint: 'institution_text_versions_version_key' }),
      Object.assign(new Error('the bundled text already applies'), { code: '23514' })
    ]) {
      const pool = createFakePool({ current: { version: 3, content: 'Old text' }, insertError });

      await assert.rejects(
        createInstallationTextsStore({ pool }).publishVersion(PUBLISH),
        { code: 'VERSION_CONFLICT', status: 409 }
      );
      assert.deepEqual(steps(pool.clientCalls).slice(-4), [
        'INSERT version',
        'ROLLBACK TO SAVEPOINT insert_text_version',
        'INSERT audit',
        'COMMIT'
      ]);
      assert.equal(auditParams(pool.clientCalls)[0][4], 'VERSION_CONFLICT');
    }
  });

  it('refuses to publish the current text again', async () => {
    const pool = createFakePool({ current: { version: 3, content: PUBLISH.content } });

    await assert.rejects(createInstallationTextsStore({ pool }).publishVersion(PUBLISH), { code: 'UNCHANGED_CONTENT', status: 409 });
    assert.equal(auditParams(pool.clientCalls)[0][4], 'UNCHANGED_CONTENT');
  });

  it('returns to the bundled text with a row without content', async () => {
    const pool = createFakePool({ current: { version: 3, content: 'Installation text' } });

    const result = await createInstallationTextsStore({ pool }).resetToBundled({
      adminUserId: 7, documentKey: 'cookie-notice', locale: 'en_US', expectedVersion: 3, requiresAcceptance: false, bundledRevision: 2
    });

    assert.equal(result.version, 4);
    // #1250: whether it asks again, and the bundled revision it returns to.
    assert.deepEqual(
      pool.clientCalls.find((call) => call.step === 'INSERT version').params,
      [1, 'cookie-notice', 'en_US', 4, null, null, 7, false, 2]
    );
    assert.deepEqual(auditParams(pool.clientCalls), [
      [7, 'institution_text.reset', null, 'succeeded', null, null, 'cookie-notice', 'en_US', 4]
    ]);
  });

  it('refuses a return while the bundled text already applies', async () => {
    for (const current of [null, { version: 2, content: null }]) {
      const pool = createFakePool({ current });
      const expectedVersion = current ? current.version : 0;

      await assert.rejects(
        createInstallationTextsStore({ pool }).resetToBundled({ adminUserId: 7, documentKey: 'terms', locale: 'es_CL', expectedVersion }),
        { code: 'ALREADY_BUNDLED', status: 409 }
      );
      assert.deepEqual(auditParams(pool.clientCalls), [
        [7, 'institution_text.reset', null, 'refused', 'ALREADY_BUNDLED', null, 'terms', 'es_CL', expectedVersion + 1]
      ]);
    }
  });

  it('rolls back an unexpected failure and records it apart, best effort', async () => {
    const pool = createFakePool({
      current: { version: 3, content: 'Old' },
      insertError: Object.assign(new Error('value too long'), { code: '23514', constraint: 'institution_text_versions_content_check' })
    });

    await assert.rejects(createInstallationTextsStore({ pool, logger: silentLogger }).publishVersion(PUBLISH), { code: '23514' });
    assert.equal(steps(pool.clientCalls).at(-1), 'ROLLBACK');
    assert.deepEqual(auditParams(pool.clientCalls), []);
    assert.deepEqual(auditParams(pool.poolCalls), [
      [7, 'institution_text.publish', null, 'failed', 'UNEXPECTED_ERROR', null, 'privacy', 'es_CL', 4]
    ]);
    assert.equal(pool.released, 1);

    const failingAudit = createFakePool({ current: { version: 3, content: 'Old' }, failOn: 'INSERT audit' });
    await assert.rejects(
      createInstallationTextsStore({ pool: failingAudit, logger: silentLogger }).publishVersion(PUBLISH),
      { code: '08006' }
    );
    assert.equal(steps(failingAudit.clientCalls).at(-1), 'ROLLBACK');
  });
});
