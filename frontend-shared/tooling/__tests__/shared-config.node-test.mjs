import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { SHARED_ALIASES, SHARED_PEER_DEPENDENCIES, sharedDependencyProblems } from '../shared-config.mjs';

test('the aliases point at frontend-shared/ and ethicapp/common/modules/', () => {
  assert.match(SHARED_ALIASES['@ethicapp/shared'], /[/\\]frontend-shared$/u);
  assert.match(SHARED_ALIASES['@ethicapp/common'], /[/\\]ethicapp[/\\]common[/\\]modules$/u);
  assert.ok(existsSync(new URL('../../rich-text/richText.js', import.meta.url)));
});

test('an app that declares every peer dependency in range has no problems', () => {
  assert.deepEqual(sharedDependencyProblems({ dependencies: { ...SHARED_PEER_DEPENDENCIES } }), []);
  const required = { react: '^19.2.4' };
  for (const range of ['^19.2.4', '~19.2.5', '19.3.0', '^19.10.0', '^19.2.10']) {
    assert.deepEqual(sharedDependencyProblems({ dependencies: { react: range } }, required), [], range);
  }
});

test('a missing, older, other-major or unparsable dependency is a problem', () => {
  const required = { react: '^19.2.4' };
  assert.match(sharedDependencyProblems({ devDependencies: { react: '^19.2.4' } }, required)[0], /not in dependencies/u);
  assert.match(sharedDependencyProblems({}, required)[0], /not in dependencies/u);
  for (const range of ['^19.1.9', '^19.2.3', '^18.3.1', '^20.0.0']) {
    assert.match(sharedDependencyProblems({ dependencies: { react: range } }, required)[0], /does not satisfy/u, range);
  }
  for (const range of ['latest', '>=19', '^19.2', '*']) {
    assert.match(sharedDependencyProblems({ dependencies: { react: range } }, required)[0], /is not an/u, range);
  }
});
