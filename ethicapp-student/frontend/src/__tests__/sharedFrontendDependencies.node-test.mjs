import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { sharedDependencyProblems } from '@ethicapp/shared/tooling/shared-config.mjs';

const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

test('this app declares the packages frontend-shared imports (#1508)', () => {
  assert.deepEqual(sharedDependencyProblems(packageJson), []);
});
