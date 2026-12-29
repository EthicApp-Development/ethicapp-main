// @vitest-environment node
// A check of this app's package.json, with no DOM. It runs in Node mode
// because shared-config.mjs builds its paths with `new URL(..., import.meta.url)`,
// which Vite rewrites into served asset URLs in DOM-mode tests.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RICH_TEXT_EDITOR_PEER_DEPENDENCIES, sharedDependencyProblems } from '@ethicapp/shared/tooling/shared-config.mjs';

const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

describe('frontend-shared peer dependencies', () => {
  it('are declared by the teacher app (#1508)', () => {
    expect(sharedDependencyProblems(packageJson)).toEqual([]);
  });

  it('include the rich text editor\'s ProseMirror packages (#1550)', () => {
    expect(sharedDependencyProblems(packageJson, RICH_TEXT_EDITOR_PEER_DEPENDENCIES)).toEqual([]);
  });
});
