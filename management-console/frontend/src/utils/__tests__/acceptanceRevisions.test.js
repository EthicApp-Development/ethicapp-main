import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { BUNDLED_TEXT_DIRECTORIES } from '../../content/bundledTexts.js';

// The console's copies of the bundled texts (#1249) against the acceptance
// revisions manifest of the auth frontend (#1250), which stores the hash of
// each file it ships. A copy that drifted from the shipped file, or a file
// changed without the manifest being updated, fails here as well as in
// auth-backend's own test.
const ROOT = new URL('../../../../../', import.meta.url);
const MANIFEST = JSON.parse(readFileSync(
  new URL('auth-backend/frontend/src/content/acceptance-revisions.json', ROOT),
  'utf8'
));
const CONSOLE_CONTENT = new URL('../../content/', import.meta.url);

describe('bundled text copies and their acceptance revisions', () => {
  for (const [documentKey, directory] of Object.entries(BUNDLED_TEXT_DIRECTORIES)) {
    for (const locale of ['es_CL', 'en_US']) {
      it(`${directory}/${locale}.md hashes to the manifest's stored hash`, () => {
        const bytes = readFileSync(new URL(`${directory}/${locale}.md`, CONSOLE_CONTENT));
        expect(createHash('sha256').update(bytes).digest('hex'), `update the copy or acceptance-revisions.json for ${documentKey}/${locale}`)
          .toBe(MANIFEST[documentKey][locale].sha256);
      });
    }
  }
});
