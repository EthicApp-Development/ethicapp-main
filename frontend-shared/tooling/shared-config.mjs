// What an app needs to use frontend-shared/ (#1508, epic #1501): the import
// aliases, the packages the shared code imports but does not install, and a
// check that an app declares those packages. Read by each consuming app's
// vite.config.js and test setup, and by its tests. Imports only Node built-ins,
// so a Vite config can load it from outside the app's root.
import { fileURLToPath } from 'node:url';

const REPO_ROOT = new URL('../../', import.meta.url);

/**
 * Import aliases, as absolute directory paths: `@ethicapp/shared/...` is this
 * folder, `@ethicapp/common/...` is ethicapp/common/modules/, which stays in
 * ethicapp/ because the backend imports it too.
 */
export const SHARED_ALIASES = Object.freeze({
  '@ethicapp/shared': fileURLToPath(new URL('frontend-shared', REPO_ROOT)),
  '@ethicapp/common': fileURLToPath(new URL('ethicapp/common/modules', REPO_ROOT))
});

/**
 * Packages the shared code imports, with the versions it is written for. Each
 * consuming app installs them: frontend-shared/ has no node_modules, and
 * resolves them from the app (Vite's resolve.dedupe, and the resolve hook of
 * node-test-aliases.mjs).
 */
export const SHARED_PEER_DEPENDENCIES = Object.freeze({
  'markdown-it': '^15.0.3',
  react: '^19.2.4'
});

/**
 * Packages the rich text editor (rich-text-editor/) imports, on top of
 * SHARED_PEER_DEPENDENCIES (#1550). Only an app that uses the editor installs
 * them, with the versions the AngularJS teacher app had when the editor's
 * helpers moved here (ethicapp/frontend/package.json, which dropped them in
 * #1585 once nothing there used them).
 */
export const RICH_TEXT_EDITOR_PEER_DEPENDENCIES = Object.freeze({
  'prosemirror-commands': '^1.7.2',
  'prosemirror-history': '^1.5.1',
  'prosemirror-keymap': '^1.2.3',
  'prosemirror-model': '^1.25.12',
  'prosemirror-schema-list': '^1.5.1',
  'prosemirror-state': '^1.4.4',
  'prosemirror-view': '^1.42.7'
});

const VERSION_RANGE = /^[\^~]?(\d+)\.(\d+)\.(\d+)$/u;

function parseRange(range) {
  const match = VERSION_RANGE.exec(String(range ?? '').trim());
  return match ? match.slice(1).map(Number) : null;
}

function isAtLeast(version, minimum) {
  for (let index = 0; index < minimum.length; index += 1) {
    if (version[index] !== minimum[index]) {
      return version[index] > minimum[index];
    }
  }
  return true;
}

/**
 * The problems of an app's package.json with the shared peer dependencies:
 * one message per package it does not declare in `dependencies`, or declares
 * with another major version or a lower minimum. Only `x.y.z`, `^x.y.z` and
 * `~x.y.z` ranges are understood. An empty array means the app is ready.
 * @param {object} packageJson - The consuming app's parsed package.json.
 * @param {object} [required] - Package name to caret range.
 * @returns {string[]}
 */
export function sharedDependencyProblems(packageJson, required = SHARED_PEER_DEPENDENCIES) {
  const declared = packageJson?.dependencies ?? {};
  return Object.entries(required).flatMap(([name, requiredRange]) => {
    if (!(name in declared)) {
      return [`${name} is not in dependencies (frontend-shared needs ${requiredRange})`];
    }
    const minimum = parseRange(requiredRange);
    const version = parseRange(declared[name]);
    if (!version) {
      return [`${name}@${declared[name]} is not an x.y.z, ^x.y.z or ~x.y.z range`];
    }
    if (version[0] !== minimum[0] || !isAtLeast(version, minimum)) {
      return [`${name}@${declared[name]} does not satisfy ${requiredRange}, which frontend-shared needs`];
    }
    return [];
  });
}
