import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import authEnUS from '../../../../../auth-backend/frontend/src/i18n/locales/en_US.js';
import authEsCL from '../../../../../auth-backend/frontend/src/i18n/locales/es_CL.js';
import { BUNDLED_TEXT_FALLBACKS } from '../../components/installation-texts/bundledText.js';
import { BUNDLED_TEXT_DIRECTORIES } from '../../content/bundledTexts.js';

// The console previews and edits installation texts with copies of the auth
// frontend's files (#1249), so the preview is what users will see and the
// editor starts from the text EthicApp ships. Each copy must stay
// byte-identical: after changing one of these files in the auth frontend,
// copy it over the console's file.
const ROOT = new URL('../../../../../', import.meta.url);
const AUTH_SRC = new URL('auth-backend/frontend/src/', ROOT);
const CONSOLE_SRC = new URL('../../', import.meta.url);

function read(base, path) {
  return readFileSync(new URL(path, base), 'utf8');
}

const COPIED_FILES = [
  'utils/legalMarkdown.js',
  'utils/legalMarkdownElements.js',
  'utils/legalTemplate.js',
  ...Object.values(BUNDLED_TEXT_DIRECTORIES).flatMap((directory) => [
    `content/${directory}/es_CL.md`,
    `content/${directory}/en_US.md`
  ])
];

describe('copies of the auth frontend files', () => {
  it.each(COPIED_FILES)('%s is a byte-identical copy', (path) => {
    expect(read(CONSOLE_SRC, path), `copy auth-backend/frontend/src/${path} over management-console/frontend/src/${path}`)
      .toBe(read(AUTH_SRC, path));
  });

  it('covers every bundled document of the auth frontend', () => {
    const authBundledTexts = read(AUTH_SRC, 'content/bundledTexts.js');
    const authDirectories = [...authBundledTexts.matchAll(/^\s+'?([a-z-]+)'?: '([a-z-]+\/[a-z-]+)',?$/gmu)]
      .map(([, documentKey, directory]) => [documentKey, directory]);

    expect(Object.fromEntries(authDirectories)).toEqual(BUNDLED_TEXT_DIRECTORIES);
  });

  it('fills missing values with the auth frontend wording', () => {
    expect(BUNDLED_TEXT_FALLBACKS.es_CL).toEqual(authEsCL.legal.fallbacks);
    expect(BUNDLED_TEXT_FALLBACKS.en_US).toEqual(authEnUS.legal.fallbacks);
  });
});
