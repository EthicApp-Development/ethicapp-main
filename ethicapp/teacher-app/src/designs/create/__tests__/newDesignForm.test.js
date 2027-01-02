import { describe, expect, it } from 'vitest';
import {
  caseAuthorsText,
  casePreviewFacts,
  isOtherTeachersCase,
  languageNameOf,
  recentCases,
  titleMatchParts
} from '../caseChoice.js';
import { defaultLanguageCode, NEW_DESIGN_LANGUAGE_SOURCES, newDesignLanguage } from '../newDesignForm.js';

const LANGUAGES = [
  { code: 'en_US', native_name: 'English' },
  { code: 'es_CL', native_name: 'Español' }
];

describe('the language a new design starts in', () => {
  it('starts in the UI language when the list has it', () => {
    expect(defaultLanguageCode(LANGUAGES, 'es_CL')).toBe('es_CL');
    expect(defaultLanguageCode([{ code: 'pt_BR' }, { code: 'en_US' }], 'es_CL')).toBe('en_US');
    expect(defaultLanguageCode([{ code: 'pt_BR' }], 'es_CL')).toBe('pt_BR');
  });

  it.each(['es_CL', 'en_US'])('starts in the UI language %s without a list, never in the fallback (#1654)', (uiLocale) => {
    expect(defaultLanguageCode([], uiLocale)).toBe(uiLocale);
    expect(defaultLanguageCode(null, uiLocale)).toBe(uiLocale);
  });

  it.each(['es_CL', 'en_US'])('is pending in %s until the list and the UI locale are known (#1654)', (uiLocale) => {
    const pending = { code: '', source: NEW_DESIGN_LANGUAGE_SOURCES.PENDING };

    expect(newDesignLanguage({ languages: [], languagesLoaded: false, uiLocale })).toEqual(pending);
    expect(newDesignLanguage({ languages: LANGUAGES, localeSettled: false, uiLocale })).toEqual(pending);
    // A failed load leaves no list: the UI's language, once it is settled.
    expect(newDesignLanguage({ languages: [], languagesLoaded: true, uiLocale }))
      .toEqual({ code: uiLocale, source: NEW_DESIGN_LANGUAGE_SOURCES.PROFILE });
    // A chosen case or a language picked by hand needs neither.
    expect(newDesignLanguage({ caseItem: { languageCode: 'pt_BR' }, languages: [], languagesLoaded: false, localeSettled: false, uiLocale }))
      .toEqual({ code: 'pt_BR', source: NEW_DESIGN_LANGUAGE_SOURCES.CASE });
    expect(newDesignLanguage({ chosenCode: 'pt_BR', languages: [], languagesLoaded: false, localeSettled: false, uiLocale }))
      .toEqual({ code: 'pt_BR', source: NEW_DESIGN_LANGUAGE_SOURCES.CHOSEN });
  });

  it('follows the chosen case until the teacher picks one by hand (decision 3)', () => {
    const englishCase = { id: 8, languageCode: 'en_US' };

    expect(newDesignLanguage({ languages: LANGUAGES, uiLocale: 'es_CL' }))
      .toEqual({ code: 'es_CL', source: NEW_DESIGN_LANGUAGE_SOURCES.PROFILE });
    expect(newDesignLanguage({ caseItem: englishCase, languages: LANGUAGES, uiLocale: 'es_CL' }))
      .toEqual({ code: 'en_US', source: NEW_DESIGN_LANGUAGE_SOURCES.CASE });
    expect(newDesignLanguage({ chosenCode: 'es_CL', caseItem: englishCase, languages: LANGUAGES, uiLocale: 'es_CL' }))
      .toEqual({ code: 'es_CL', source: NEW_DESIGN_LANGUAGE_SOURCES.CHOSEN });
  });

  it('keeps the profile\'s language for a case in a language the list lacks', () => {
    expect(newDesignLanguage({ caseItem: { languageCode: 'fr_FR' }, languages: LANGUAGES, uiLocale: 'es_CL' }))
      .toEqual({ code: 'es_CL', source: NEW_DESIGN_LANGUAGE_SOURCES.PROFILE });
    // Before the list loads, the case's language is taken as it is.
    expect(newDesignLanguage({ caseItem: { languageCode: 'fr_FR' }, languages: [], uiLocale: 'es_CL' }))
      .toEqual({ code: 'fr_FR', source: NEW_DESIGN_LANGUAGE_SOURCES.CASE });
  });
});

describe('what the case search shows of a case', () => {
  it('names every author, or the first one without a list', () => {
    expect(caseAuthorsText({ authors: [{ authorFirstname: 'Ana', authorLastname: 'Rojas' }, { authorFirstname: 'Luis' }] }))
      .toBe('Ana Rojas, Luis');
    expect(caseAuthorsText({ authorFirstname: 'Laura', authorLastname: 'Méndez', authors: [] })).toBe('Laura Méndez');
    expect(caseAuthorsText({})).toBe('');
  });

  it('cuts the title around the query, ignoring letter case', () => {
    expect(titleMatchParts('Caso Sebastián', 'seb')).toEqual([
      { text: 'Caso ', match: false },
      { text: 'Seb', match: true },
      { text: 'astián', match: false }
    ]);
    expect(titleMatchParts('Sebastián', 'SEB')).toEqual([{ text: 'Seb', match: true }, { text: 'astián', match: false }]);
    expect(titleMatchParts('Caso', 'Rojas')).toEqual([{ text: 'Caso', match: false }]);
    expect(titleMatchParts('Caso', '')).toEqual([{ text: 'Caso', match: false }]);
  });

  it('lists the five cases changed last as the recent ones', () => {
    const cases = [
      { id: 1, updatedAt: '2026-12-01T00:00:00Z' },
      { id: 2, updatedAt: '2026-12-05T00:00:00Z' },
      { id: 3, updatedAt: null },
      { id: 4, updatedAt: '2026-12-03T00:00:00Z' },
      { id: 5, updatedAt: '2026-12-05T00:00:00Z' },
      { id: 6, updatedAt: '2026-12-04T00:00:00Z' },
      { id: 7, updatedAt: '2026-12-02T00:00:00Z' }
    ];
    expect(recentCases(cases).map((caseItem) => caseItem.id)).toEqual([5, 2, 6, 4, 7]);
    expect(recentCases(null)).toEqual([]);
  });

  it('tells another teacher\'s case once the teacher is known', () => {
    expect(isOtherTeachersCase({ creator: 9 }, 4)).toBe(true);
    expect(isOtherTeachersCase({ creator: '4' }, 4)).toBe(false);
    expect(isOtherTeachersCase({ creator: 9 }, null)).toBe(false);
  });

  it('names a language by its code, or shows the code', () => {
    expect(languageNameOf(LANGUAGES, 'es_CL')).toBe('Español');
    expect(languageNameOf(LANGUAGES, 'fr_FR')).toBe('fr_FR');
  });

  it('gathers the preview\'s facts: PDF, tags, material, sharing and owner', () => {
    expect(casePreviewFacts({
      creator: 9,
      visibility: 'public',
      pdfPath: '/uploads/cases/8.pdf',
      documentProcessing: { status: 'completed', pageCount: 1 },
      tags: [{ label: 'Honesty' }],
      videos: [{}],
      documents: [{}, {}]
    }, { teacherId: 4 })).toEqual({
      pdf: { labelKey: 'cases_status_ready', status: 'ready', pages: { key: 'case_editor_pdf_pages_one', params: { count: 1 } } },
      tags: ['Honesty'],
      material: [
        { key: 'cases_meta_videos_one', params: { count: 1 } },
        { key: 'cases_meta_documents_other', params: { count: 2 } }
      ],
      shared: true,
      otherTeachers: true
    });
    expect(casePreviewFacts({ creator: 4, visibility: 'private', pdfPath: 'x.pdf', documentProcessing: { status: 'failed' } }, { teacherId: 4 }))
      .toMatchObject({ pdf: { labelKey: 'cases_status_pdf_error', pages: null }, tags: [], material: [], shared: false, otherTeachers: false });
    expect(casePreviewFacts({ creator: 4 }).pdf).toBeNull();
  });
});
