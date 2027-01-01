// The create page's rules (#1553, epic #1505; #1644): the tag limit, the
// language a new design starts in, and what POST /designs receives.
import { newSemanticDifferentialDesign } from '@ethicapp/common/design-templates/sd.template.js';

// The create page's fields' ids, which its problem summary links to.
export const NEW_DESIGN_FIELD_IDS = Object.freeze({
  title: 'new-design-title',
  language: 'new-design-language'
});

// The most tags a design may carry.
export const MAX_DESIGN_TAGS = 5;

/**
 * The language a new design starts in: the UI's when the list has it, else
 * `fallback` when it has that, else the list's first.
 */
export function defaultLanguageCode(languages, uiLocale, fallback = 'en_US') {
  const list = Array.isArray(languages) ? languages : [];
  if (list.some((language) => language.code === uiLocale)) {
    return uiLocale;
  }
  if (list.some((language) => language.code === fallback)) {
    return fallback;
  }
  return list[0]?.code || fallback || uiLocale;
}

// Where a new design's language comes from (#1644, decision 3 of
// docs/design/design-create/).
export const NEW_DESIGN_LANGUAGE_SOURCES = Object.freeze({
  // The teacher picked it by hand.
  CHOSEN: 'chosen',
  // The chosen case is in it.
  CASE: 'case',
  // The profile's language (defaultLanguageCode).
  PROFILE: 'profile'
});

/**
 * The language a new design starts in, and where it comes from: the one
 * the teacher picked by hand; else, while a case is chosen, the case's
 * language when the list has it (or while the list has not loaded); else
 * the profile's (defaultLanguageCode). A language picked by hand stays when
 * the case changes or is removed.
 * @returns {{ code: string, source: string }}
 */
export function newDesignLanguage({ chosenCode = null, caseItem = null, languages, uiLocale }) {
  if (chosenCode) {
    return { code: chosenCode, source: NEW_DESIGN_LANGUAGE_SOURCES.CHOSEN };
  }
  const caseCode = caseItem?.languageCode;
  const list = Array.isArray(languages) ? languages : [];
  if (caseCode && (list.length === 0 || list.some((language) => language.code === caseCode))) {
    return { code: caseCode, source: NEW_DESIGN_LANGUAGE_SOURCES.CASE };
  }
  return { code: defaultLanguageCode(list, uiLocale), source: NEW_DESIGN_LANGUAGE_SOURCES.PROFILE };
}

/**
 * What POST /designs receives for the form: a new ethicapp-design/v2
 * document with the title (#1329), and the case, tags and language as the
 * design's columns beside it (#1326). The case is optional.
 */
export function newDesignFields({ title, caseItem, tags, languageCode }) {
  return {
    design: newSemanticDifferentialDesign(title.trim()),
    caseId: caseItem?.id ?? null,
    tagIds: (Array.isArray(tags) ? tags : []).map((tag) => tag.id),
    languageCode
  };
}

/** A case as the case selector names it: its title, and its authors when it has them. */
export function caseLabel(caseItem) {
  if (!caseItem) {
    return '';
  }
  const author = `${caseItem.authorFirstname || ''} ${caseItem.authorLastname || ''}`.trim();
  return author ? `${caseItem.title} (${author})` : caseItem.title;
}
