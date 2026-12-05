import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { hasAiAdditionsConnection, parseAnonymizationSchedule } from './installation-facts.js';

describe('parseAnonymizationSchedule', () => {
  test('returns no dates when nothing is configured', () => {
    assert.deepStrictEqual(parseAnonymizationSchedule(undefined), []);
    assert.deepStrictEqual(parseAnonymizationSchedule(null), []);
    assert.deepStrictEqual(parseAnonymizationSchedule(''), []);
    assert.deepStrictEqual(parseAnonymizationSchedule('  '), []);
    assert.deepStrictEqual(parseAnonymizationSchedule(' , '), []);
  });

  test('reads a single date', () => {
    assert.deepStrictEqual(parseAnonymizationSchedule('06-30'), ['06-30']);
  });

  test('reads a list in calendar order without duplicates', () => {
    assert.deepStrictEqual(
      parseAnonymizationSchedule(' 07-01, 01-01 ,07-01'),
      ['01-01', '07-01']
    );
  });

  test('accepts the leap day', () => {
    assert.deepStrictEqual(parseAnonymizationSchedule('02-29'), ['02-29']);
  });

  test('returns no dates when any entry is not a real MM-DD date', () => {
    for (const value of ['6-30', '06/30', '13-01', '00-10', '04-31', '02-30', '06-00', 'june', '06-30,soon', '2027-06-30']) {
      assert.deepStrictEqual(parseAnonymizationSchedule(value), [], value);
    }
  });
});

describe('hasAiAdditionsConnection', () => {
  test('is true when the connection row exists', async () => {
    const db = { query: async () => ({ rows: [{ '?column?': 1 }] }) };
    assert.strictEqual(await hasAiAdditionsConnection(db), true);
  });

  test('is false without a connection row', async () => {
    const queries = [];
    const db = {
      query: async (sql) => {
        queries.push(sql);
        return { rows: [] };
      }
    };

    assert.strictEqual(await hasAiAdditionsConnection(db), false);
    assert.match(queries[0], /FROM ai_additions_connection/);
  });
});
