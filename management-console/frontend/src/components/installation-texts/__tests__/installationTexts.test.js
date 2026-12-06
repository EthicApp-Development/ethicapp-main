import { describe, expect, it } from 'vitest';

import enUS from '../../../i18n/locales/en_US.js';
import esCL from '../../../i18n/locales/es_CL.js';
import {
  DOCUMENT_KEYS,
  MAX_CONTENT_LENGTH,
  TEXT_LOCALES,
  characterCount,
  currentInstallationText,
  describeChanges,
  documentLabelKey,
  editorPath,
  editorState,
  historyPath,
  installationTextErrorKey,
  isKnownText,
  localeLabelKey,
  publishConsequences,
  publisherLabel,
  summarizeChanges
} from '../installationTexts.js';

function translator(dictionary) {
  return (key, replacements = {}) => {
    const template = key.split('.').reduce((node, part) => node?.[part], dictionary);
    if (typeof template !== 'string') {
      throw new Error(`Missing translation: ${key}`);
    }
    return Object.entries(replacements).reduce(
      (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
      template
    );
  };
}

// Every string leaf of a catalog, by its dotted path.
function leaves(node, prefix = '') {
  return Object.entries(node).flatMap(([key, value]) => (
    typeof value === 'string' ? [`${prefix}${key}`] : leaves(value, `${prefix}${key}.`)
  ));
}

const PREVIOUS = [
  '## Información sobre protección de datos',
  '',
  'La Universidad de Valladolid trata los datos.',
  '',
  '## Conservación',
  '',
  'Las copias se conservan un mes.',
  '',
  '## Sus derechos',
  '',
  'Escriba a dpo@example.org.'
].join('\n');

describe('installation texts helpers', () => {
  it('knows the four documents in the two locales', () => {
    expect(DOCUMENT_KEYS).toEqual(['privacy', 'sign-up-notice', 'terms', 'cookie-notice']);
    expect(TEXT_LOCALES).toEqual(['es_CL', 'en_US']);
    expect(isKnownText('sign-up-notice', 'en_US')).toBe(true);
    expect(isKnownText('imprint', 'en_US')).toBe(false);
    expect(isKnownText('privacy', 'es_ES')).toBe(false);
    expect(editorPath('cookie-notice', 'es_CL')).toBe('/texts/cookie-notice/es_CL');
    expect(historyPath('cookie-notice', 'es_CL')).toBe('/texts/cookie-notice/es_CL/history');
  });

  it('labels every document and locale in both languages', () => {
    for (const t of [translator(esCL), translator(enUS)]) {
      for (const documentKey of DOCUMENT_KEYS) {
        for (const field of ['name', 'where', 'previewWhere']) {
          expect(t(documentLabelKey(documentKey, field))).not.toBe('');
        }
      }
      for (const locale of TEXT_LOCALES) {
        expect(t(localeLabelKey(locale))).not.toBe('');
      }
    }
  });

  it('has the same keys in both catalogs', () => {
    expect(leaves(esCL.pages.installationTexts)).toEqual(leaves(enUS.pages.installationTexts));
    expect(esCL.nav.installationTexts).toBe('Textos legales');
    expect(enUS.nav.installationTexts).toBe('Legal texts');
  });

  it('counts characters as the database does', () => {
    expect(characterCount('a😀b')).toBe(3);
    expect(characterCount(null)).toBe(0);
  });

  it('describes the draft: unsaved, over the limit, empty, unchanged', () => {
    const published = '## Datos\n\nTexto.';

    expect(editorState({ draft: published, baseline: published, currentContent: published })).toEqual({
      characters: 16, empty: false, overLimit: false, dirty: false, unchanged: true, canReview: false
    });
    expect(editorState({ draft: `${published} Más.`, baseline: published, currentContent: published }))
      .toMatchObject({ dirty: true, unchanged: false, canReview: true });
    expect(editorState({ draft: '  \n ', baseline: published, currentContent: published }))
      .toMatchObject({ empty: true, dirty: true, canReview: false });
    expect(editorState({ draft: 'x'.repeat(MAX_CONTENT_LENGTH + 1), baseline: published, currentContent: published }))
      .toMatchObject({ overLimit: true, characters: MAX_CONTENT_LENGTH + 1, canReview: false });
    expect(editorState({ draft: '😀'.repeat(MAX_CONTENT_LENGTH), baseline: '', currentContent: null }))
      .toMatchObject({ overLimit: false, canReview: true });
    // While the bundled text applies, the unchanged bundled text can be published.
    expect(editorState({ draft: 'Bundled', baseline: 'Bundled', currentContent: null }))
      .toMatchObject({ dirty: false, unchanged: false, canReview: true });
  });

  it('finds the current installation text of a document', () => {
    const text = { version: 2, kind: 'text', content: 'Hola' };
    expect(currentInstallationText({ versions: [text] })).toBe(text);
    expect(currentInstallationText({ versions: [{ version: 3, kind: 'bundled', content: null }, text] })).toBeNull();
    expect(currentInstallationText({ versions: [] })).toBeNull();
    expect(currentInstallationText(null)).toBeNull();
  });

  it('names the sections a publication changes', () => {
    const next = PREVIOUS
      .replace('un mes.', 'una semana.')
      .replace('Escriba a', 'Escriba a la oficina en')
      .concat('\n\n## Contacto\n\nSecretaría General.');

    expect(summarizeChanges(PREVIOUS, next)).toEqual({
      changedSections: [
        { title: 'Conservación', change: 'changed' },
        { title: 'Sus derechos', change: 'changed' },
        { title: 'Contacto', change: 'added' }
      ],
      characters: characterCount(next),
      previousCharacters: characterCount(PREVIOUS)
    });

    const withoutRights = PREVIOUS.split('\n## Sus derechos')[0];
    expect(summarizeChanges(PREVIOUS, `Introducción.\n\n${withoutRights}`).changedSections).toEqual([
      { title: '', change: 'added' },
      { title: 'Sus derechos', change: 'removed' }
    ]);
    expect(summarizeChanges(PREVIOUS, `${PREVIOUS}\n\n`).changedSections).toEqual([]);
  });

  it('writes the summary in both languages', () => {
    const next = PREVIOUS.replace('un mes.', 'una semana, y otras cosas más largas.').concat('\n\n## Contacto\n\nX.');
    const summary = summarizeChanges(PREVIOUS, next);

    expect(describeChanges(summary, translator(esCL), 'es_CL')).toBe(
      `2 secciones modificadas (Conservación, Contacto (nueva)) · ${summary.characters} caracteres (antes ${summary.previousCharacters}).`
    );
    expect(describeChanges(summarizeChanges('a', 'b'), translator(enUS), 'en_US')).toBe(
      '1 section changed (opening text) · 1 characters (before 1).'
    );
    const spanishNumber = new Intl.NumberFormat('es-CL');
    expect(describeChanges(summarizeChanges('a'.repeat(3180), 'b'.repeat(3412)), translator(esCL), 'es_CL')).toBe(
      `1 sección modificada (texto inicial) · ${spanishNumber.format(3412)} caracteres (antes ${spanishNumber.format(3180)}).`
    );
    expect(describeChanges(summarizeChanges('a', 'a\n'), translator(enUS), 'en_US'))
      .toBe('No content changes in the sections · 2 characters (before 1).');

    // A text replaced as a whole names its first sections only.
    const many = Array.from({ length: 8 }, (_, index) => `## S${index + 1}\n\nText.`).join('\n\n');
    expect(describeChanges(summarizeChanges('', many), translator(enUS), 'en_US'))
      .toMatch(/^8 sections changed \(S1 \(new\), S2 \(new\), S3 \(new\), S4 \(new\), and 4 more\) · /u);
  });

  it('lists what publishing does, without promising that users will be asked to accept it', () => {
    for (const [dictionary, acceptWord] of [[esCL, /acept/iu], [enUS, /accept/iu]]) {
      const t = translator(dictionary);
      const withVersion = publishConsequences({ t, documentKey: 'privacy', currentVersion: 3 });
      const fromBundled = publishConsequences({ t, documentKey: 'sign-up-notice', currentVersion: null });

      expect(withVersion).toHaveLength(3);
      expect(withVersion[0]).toContain('3');
      expect(fromBundled[0]).not.toContain('{{');
      for (const sentence of [...withVersion, ...fromBundled]) {
        expect(sentence).not.toMatch(acceptWord);
      }
    }
    expect(publishConsequences({ t: translator(esCL), documentKey: 'privacy', currentVersion: 3 })).toEqual([
      'La versión 3 deja de mostrarse y queda en el historial.',
      'Los usuarios verán la versión nueva en la página de privacidad y el registro desde que carguen la página de nuevo.',
      'La publicación queda en el registro de auditoría con tu cuenta, sin el contenido del texto.'
    ]);
  });

  it('names the publisher, or the account id when the account is gone', () => {
    const t = translator(enUS);
    expect(publisherLabel({ id: 7, name: 'Ana Rojas' }, t)).toBe('Ana Rojas');
    expect(publisherLabel({ id: 99, name: null }, t)).toBe('Account #99');
    expect(publisherLabel(null, t)).toBe('—');
  });

  it('maps the API errors to messages', () => {
    const t = translator(enUS);
    for (const code of ['VERSION_CONFLICT', 'UNCHANGED_CONTENT', 'ALREADY_BUNDLED', 'EMPTY_CONTENT', 'CONTENT_TOO_LONG',
      'CHANGE_REASON_TOO_LONG', 'UNKNOWN_DOCUMENT', 'Request failed']) {
      expect(t(installationTextErrorKey({ code }))).not.toBe('');
    }
    expect(installationTextErrorKey({ code: 'VERSION_CONFLICT' })).toBe('pages.installationTexts.errors.versionConflict');
    expect(installationTextErrorKey(new Error('boom'))).toBe('pages.installationTexts.errors.saveFailed');
  });
});
