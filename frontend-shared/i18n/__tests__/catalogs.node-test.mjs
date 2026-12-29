import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogText, mergeCatalogs, placeholdersOf } from '../catalogs.js';

test('merges nested groups, a later catalog winning on the same key', () => {
  const base = { title: 'Base', group: { kept: 'Kept', replaced: 'Old' } };
  const override = { group: { replaced: 'New', added: 'Added' }, extra: 'Extra' };

  assert.deepEqual(mergeCatalogs(base, override), {
    title: 'Base',
    group: { kept: 'Kept', replaced: 'New', added: 'Added' },
    extra: 'Extra'
  });
});

test('leaves its arguments unchanged', () => {
  const base = { group: { a: 'A' } };
  const override = { group: { b: 'B' } };
  const merged = mergeCatalogs(base, override);

  merged.group.c = 'C';
  assert.deepEqual(base, { group: { a: 'A' } });
  assert.deepEqual(override, { group: { b: 'B' } });
});

test('reads the text of a flat or nested key, and nothing for a group or a missing key', () => {
  const catalog = { flat_key: 'Flat', group: { nested: 'Nested' } };

  assert.equal(catalogText(catalog, 'flat_key'), 'Flat');
  assert.equal(catalogText(catalog, 'group.nested'), 'Nested');
  assert.equal(catalogText(catalog, 'group'), undefined);
  assert.equal(catalogText(catalog, 'group.missing'), undefined);
  assert.equal(catalogText(catalog, 'flat_key.deeper'), undefined);
  assert.equal(catalogText(catalog, 'toString'), undefined);
});

test('lists the placeholders the translator fills', () => {
  assert.deepEqual(placeholdersOf('{{ total }} of {{count}}, {{count}} again'), ['count', 'total']);
  assert.deepEqual(placeholdersOf('No placeholders'), []);
});
