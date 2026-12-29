// The create page's rules (#1553, epic #1505), from the AngularJS
// CreateDesignController and LanguageCatalogService.
import { newSemanticDifferentialDesign } from '@ethicapp/common/design-templates/sd.template.js';

// The tags a design may carry, as the AngularJS tag selector allows.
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
