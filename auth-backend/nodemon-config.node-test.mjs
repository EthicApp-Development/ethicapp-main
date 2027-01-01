// nodemon.json limits what restarts the development server to the server's
// own sources (#1635). The Compose stack mounts all of auth-backend at /app,
// where the auth frontend and its Vite dev server live too, and a restart
// makes the API answer 502 for a few seconds. These tests keep the watch list
// in step with the code: every entry exists, every module that server.js
// reaches through relative imports is under an entry, and nothing of the
// frontend is watched but the bundled texts' manifest, which the server reads
// once and keeps in memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ACCEPTANCE_REVISIONS_FILE, BUNDLED_CONTENT_ROOT } from './services/text-acceptance.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'nodemon.json'), 'utf8'));

// Static `import ... from './x.js'`, `import './x.js'` and `import('./x.js')`.
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

// A watch entry ending in a slash is a directory; any other entry is a file.
function isWatched(file) {
  const relative = path.relative(ROOT, file).split(path.sep).join('/');
  return config.watch.some((entry) => (entry.endsWith('/') ? relative.startsWith(entry) : relative === entry));
}

function modulesReachedFrom(entryFile) {
  const reached = new Set();
  const pending = [entryFile];
  while (pending.length > 0) {
    const file = pending.pop();
    if (reached.has(file)) {
      continue;
    }
    reached.add(file);
    const source = fs.readFileSync(file, 'utf8');
    for (const [, specifier] of source.matchAll(RELATIVE_IMPORT)) {
      pending.push(path.resolve(path.dirname(file), specifier));
    }
  }
  return [...reached];
}

test('every watched path exists', () => {
  for (const entry of config.watch) {
    const stats = fs.statSync(path.join(ROOT, entry), { throwIfNoEntry: false });
    assert.ok(stats, `${entry} does not exist`);
    assert.equal(stats.isDirectory(), entry.endsWith('/'), `${entry}: a directory entry ends in a slash, a file entry does not`);
  }
});

test('every module the server loads is watched', () => {
  const unwatched = modulesReachedFrom(path.join(ROOT, 'server.js'))
    .filter((file) => !isWatched(file))
    .map((file) => path.relative(ROOT, file));
  assert.deepEqual(unwatched, []);
});

test('of the frontend and the static files, only the bundled texts manifest is watched', () => {
  const manifest = path.relative(ROOT, path.join(BUNDLED_CONTENT_ROOT, ACCEPTANCE_REVISIONS_FILE)).split(path.sep).join('/');
  const outsideServer = config.watch.filter((entry) => entry.startsWith('frontend/') || entry.startsWith('public/'));
  assert.deepEqual(outsideServer, [manifest]);
});
