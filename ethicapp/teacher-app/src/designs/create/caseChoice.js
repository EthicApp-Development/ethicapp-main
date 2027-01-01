// What the create page's case search shows of a case (#1644, frames C and D
// of docs/design/design-create/): the result rows, "Tus casos recientes" and
// the chosen case's preview. Plain functions over the cases GET
// /cases/search and GET /cases answer, which carry every field used here.
import { casePdfState } from '../../cases/editor/caseForm.js';

// How CaseSearchSelector shows the chosen case.
export const CASE_SELECTOR_VARIANTS = Object.freeze({
  // The case's label in the field and a "Caso actual" line under it (the
  // design editor's "Datos del diseño", #1555).
  LINE: 'line',
  // Richer result rows, and the chosen case as a preview in place of the
  // search (the create page, #1644).
  PREVIEW: 'preview'
});

// How many of the teacher's cases "Tus casos recientes" lists.
export const RECENT_CASES_LIMIT = 5;

function personName(person) {
  return `${person?.authorFirstname || ''} ${person?.authorLastname || ''}`.trim();
}

/** The case's authors, in order and joined by commas; its first author when it has no list. */
export function caseAuthorsText(caseItem) {
  const authors = Array.isArray(caseItem?.authors) ? caseItem.authors.map(personName).filter(Boolean) : [];
  return authors.length > 0 ? authors.join(', ') : personName(caseItem);
}

/**
 * The title cut around the first place `query` appears in it, ignoring
 * letter case, so the match can show in bold: `[{ text, match }]`. A title
 * without the query is one part.
 */
export function titleMatchParts(title, query) {
  const text = String(title ?? '');
  const wanted = String(query ?? '').trim().toLocaleLowerCase();
  const at = wanted ? text.toLocaleLowerCase().indexOf(wanted) : -1;
  if (at < 0) {
    return [{ text, match: false }];
  }
  return [
    { text: text.slice(0, at), match: false },
    { text: text.slice(at, at + wanted.length), match: true },
    { text: text.slice(at + wanted.length), match: false }
  ].filter((part) => part.text !== '');
}

function timeOf(value) {
  const time = Date.parse(value ?? '');
  return Number.isNaN(time) ? 0 : time;
}

/**
 * "Tus casos recientes": the teacher's own cases (GET /cases) changed last,
 * by `updatedAt`, then the newest id, at most `limit`.
 */
export function recentCases(cases, limit = RECENT_CASES_LIMIT) {
  return (Array.isArray(cases) ? [...cases] : [])
    .sort((left, right) => (timeOf(right.updatedAt) - timeOf(left.updatedAt)) || (Number(right.id) - Number(left.id)))
    .slice(0, limit);
}

/** Whether the case is another teacher's; false while the teacher's id is unknown. */
export function isOtherTeachersCase(caseItem, teacherId) {
  if (teacherId === null || teacherId === undefined || caseItem?.creator === undefined || caseItem?.creator === null) {
    return false;
  }
  return Number(caseItem.creator) !== Number(teacherId);
}

/** Whether other teachers can use the case: it is public. */
export function isSharedCase(caseItem) {
  return caseItem?.visibility === 'public' || caseItem?.public === true;
}

/** The name of a language of GET /languages, by its code; the code when the list lacks it. */
export function languageNameOf(languages, code) {
  const list = Array.isArray(languages) ? languages : [];
  return list.find((language) => language.code === code)?.native_name || code || '';
}

function countPart(prefix, count) {
  return { key: count === 1 ? `${prefix}_one` : `${prefix}_other`, params: { count } };
}

/**
 * The chosen case's preview (frame D): its PDF's pages and state with the
 * Cases page's labels (null without a PDF), its tags' labels, its material
 * as count texts, and whether it is shared and whether it is another
 * teacher's.
 * @returns {{ pdf: { labelKey: string, status: string, pages: { key: string,
 *   params: object }|null }|null, tags: string[], material: { key: string,
 *   params: object }[], shared: boolean, otherTeachers: boolean }}
 */
export function casePreviewFacts(caseItem, { teacherId = null } = {}) {
  let pdf = null;
  if (caseItem?.pdfPath) {
    const state = casePdfState(caseItem);
    pdf = {
      labelKey: state.labelKey,
      status: state.status,
      pages: state.pageCount ? countPart('case_editor_pdf_pages', state.pageCount) : null
    };
  }
  const lengthOf = (value) => (Array.isArray(value) ? value.length : 0);
  const material = [];
  if (lengthOf(caseItem?.videos) > 0) {
    material.push(countPart('cases_meta_videos', lengthOf(caseItem.videos)));
  }
  if (lengthOf(caseItem?.documents) > 0) {
    material.push(countPart('cases_meta_documents', lengthOf(caseItem.documents)));
  }
  return {
    pdf,
    tags: (Array.isArray(caseItem?.tags) ? caseItem.tags : []).map((tag) => tag.label).filter(Boolean),
    material,
    shared: isSharedCase(caseItem),
    otherTeachers: isOtherTeachersCase(caseItem, teacherId)
  };
}
