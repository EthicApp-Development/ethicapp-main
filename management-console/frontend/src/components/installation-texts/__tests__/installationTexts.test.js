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
  acceptedByLabel,
  isAskedAtSignIn,
  publishConsequences,
  publisherLabel,
  resetTextKeys,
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

  it('lists what publishing does, starting with the accounts that must accept it (#1250)', () => {
    expect(publishConsequences({ t: translator(esCL), documentKey: 'privacy', currentVersion: 3, accountsAsked: 1058 }))
      .toEqual([
        `${new Intl.NumberFormat('es-CL').format(1058)} cuentas activas deberán aceptar la versión nueva en su próximo inicio de sesión. Hasta entonces no podrán entrar a la aplicación.`,
        'La versión 3 deja de mostrarse y queda en el historial.',
        'Los usuarios verán la versión nueva en la página de privacidad y el registro desde que carguen la página de nuevo.',
        'La publicación queda en el registro de auditoría con tu cuenta, sin el contenido del texto.'
      ]);

    for (const [dictionary, acceptWord] of [[esCL, /acept/iu], [enUS, /accept/iu]]) {
      const t = translator(dictionary);
      // The sign-up notice is asked for too; an unknown figure still says
      // that every account must accept.
      for (const accountsAsked of [58, 1, 0, null]) {
        const sentences = publishConsequences({ t, documentKey: 'sign-up-notice', currentVersion: null, accountsAsked });
        expect(sentences).toHaveLength(4);
        expect(sentences[0]).toMatch(acceptWord);
        expect(sentences[0]).not.toContain('{{');
        expect(sentences.slice(1).some((sentence) => acceptWord.test(sentence))).toBe(false);
      }

      // The terms of use and the cookie notice are not asked for again.
      for (const documentKey of ['terms', 'cookie-notice']) {
        const sentences = publishConsequences({ t, documentKey, currentVersion: 3, accountsAsked: null });
        expect(sentences).toHaveLength(3);
        expect(sentences[0]).toContain('3');
        for (const sentence of sentences) {
          expect(sentence).not.toMatch(acceptWord);
        }
      }
    }

    expect(publishConsequences({ t: translator(enUS), documentKey: 'privacy', currentVersion: 3, accountsAsked: 1, locale: 'en_US' })[0])
      .toBe('1 active account must accept the new version at its next sign-in. Until then it cannot use the application.');
  });

  it('counts the accounts up to date on the version in force, and who accepted each earlier one (#1250)', () => {
    const t = translator(esCL);
    const figures = {
      askedAtSignIn: true,
      accountsAsked: 58,
      upToDate: 41,
      versions: [
        { versionId: 30, version: 3, bundled: false, requiresAcceptance: false, effective: true, acceptedBy: 2 },
        { versionId: 20, version: 2, bundled: false, requiresAcceptance: true, effective: false, acceptedBy: 12 },
        { versionId: 10, version: 1, bundled: false, requiresAcceptance: true, effective: false, acceptedBy: 1 }
      ],
      bundledWithoutVersion: { acceptedBy: 0 }
    };

    // The version in force, a minor one here: the accounts up to date.
    expect(acceptedByLabel(figures, { id: 30 }, t, 'es_CL')).toBe('41 de 58 cuentas');
    expect(acceptedByLabel(figures, { id: 20 }, t, 'es_CL')).toBe('12 cuentas');
    expect(acceptedByLabel(figures, { id: 10 }, t, 'es_CL')).toBe('1 cuenta');
    expect(acceptedByLabel(figures, null, t, 'es_CL')).toBe('Sin registro');
    expect(acceptedByLabel({ ...figures, bundledWithoutVersion: { acceptedBy: 7 } }, null, t, 'es_CL')).toBe('7 cuentas');
    // The bundled text in force whose revision auth-backend could not name.
    expect(acceptedByLabel({ ...figures, upToDate: null }, { id: 30 }, t, 'es_CL')).toBe('—');
    // The terms: who accepted the version, without "of N".
    expect(acceptedByLabel({ ...figures, askedAtSignIn: false, accountsAsked: null, upToDate: null }, { id: 30 }, t, 'es_CL')).toBe('2 cuentas');
    expect(acceptedByLabel(figures, { id: 99 }, t, 'es_CL')).toBe('—');
    expect(acceptedByLabel(null, { id: 30 }, t, 'es_CL')).toBe('—');
    expect(acceptedByLabel({ ...figures, accountsAsked: 1, upToDate: 1 }, { id: 30 }, translator(enUS), 'en_US'))
      .toBe('1 of 1 account');
  });

  it('says that a minor change asks nobody (#1250)', () => {
    for (const [dictionary, acceptWord] of [[esCL, /acept/iu], [enUS, /accept/iu]]) {
      const t = translator(dictionary);
      const minor = publishConsequences({ t, documentKey: 'privacy', currentVersion: 3, accountsAsked: 58, requiresAcceptance: false });
      expect(minor).toHaveLength(4);
      expect(minor[0]).toBe(t('pages.installationTexts.publish.consequences.noAcceptance'));
      expect(minor[0]).not.toContain('58');
      expect(minor[0]).toMatch(acceptWord);
      expect(t(resetTextKeys('privacy', false).description)).not.toMatch(acceptWord);
      expect(t(resetTextKeys('privacy', false).bundledShown)).not.toMatch(acceptWord);
    }
  });

  it('says that a return to the bundled text is accepted again only for the documents asked for at sign-in (#1250)', () => {
    expect(isAskedAtSignIn('privacy')).toBe(true);
    expect(isAskedAtSignIn('sign-up-notice')).toBe(true);
    expect(isAskedAtSignIn('terms')).toBe(false);
    for (const [dictionary, acceptWord] of [[esCL, /acept/iu], [enUS, /accept/iu]]) {
      const t = translator(dictionary);
      const asked = resetTextKeys('privacy');
      const notAsked = resetTextKeys('cookie-notice');
      expect(t(asked.description)).toMatch(acceptWord);
      expect(t(asked.bundledShown)).toMatch(acceptWord);
      expect(t(notAsked.description)).not.toMatch(acceptWord);
      expect(t(notAsked.bundledShown)).not.toMatch(acceptWord);
    }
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
