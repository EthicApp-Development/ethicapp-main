// The acceptance revisions of the bundled texts (epic #1245, #1250). Each
// bundled file has a revision and the hash of its content in
// acceptance-revisions.json. Raising the revision asks every account of an
// installation that uses the bundled text to accept it again at its next
// sign-in; editing the file without raising it asks nobody. This test makes
// the choice explicit: any change of a file fails it until the stored hash
// is updated, and the revision raised when users must accept again.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';

const CONTENT = new URL('./', import.meta.url);
const DIRECTORIES = Object.freeze({
  privacy: 'legal/privacy',
  terms: 'legal/terms',
  'cookie-notice': 'notices/cookie',
  'sign-up-notice': 'notices/sign-up'
});
const LOCALES = Object.freeze(['es_CL', 'en_US']);

const manifest = JSON.parse(readFileSync(new URL('acceptance-revisions.json', CONTENT), 'utf8'));

describe('acceptance revisions of the bundled texts', () => {
  test('cover every bundled document and locale, and nothing else', () => {
    assert.deepEqual(Object.keys(manifest).sort(), Object.keys(DIRECTORIES).sort());
    for (const documentKey of Object.keys(DIRECTORIES)) {
      assert.deepEqual(Object.keys(manifest[documentKey]).sort(), [...LOCALES].sort(), documentKey);
    }
  });

  for (const [documentKey, directory] of Object.entries(DIRECTORIES)) {
    for (const locale of LOCALES) {
      const file = `${directory}/${locale}.md`;

      test(`${file} matches its stored hash`, () => {
        const entry = manifest[documentKey][locale];
        const sha256 = crypto.createHash('sha256').update(readFileSync(new URL(file, CONTENT))).digest('hex');

        assert.ok(Number.isSafeInteger(entry.revision) && entry.revision >= 1, `${file}: the revision is an integer from 1`);
        assert.equal(
          sha256,
          entry.sha256,
          `${file} changed. In auth-backend/frontend/src/content/acceptance-revisions.json, set ` +
          `"${documentKey}"."${locale}".sha256 to "${sha256}", and raise its revision (now ${entry.revision}) ` +
          'only if users must accept the text again: then every account of an installation that uses the ' +
          'bundled text is asked at its next sign-in.'
        );
      });
    }
  }
});
