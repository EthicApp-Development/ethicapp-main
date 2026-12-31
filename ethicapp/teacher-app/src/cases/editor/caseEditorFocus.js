// Moving the teacher to a place of the case form (#1607): a section from the
// index or the "Secciones" menu, a field from the problem summary. The form's
// sections keep `scroll-margin-top` (case-editor.scss), so what is reached
// shows below the sticky editor bar.
import { caseSectionElementId } from './caseForm.js';

function reach(element, block) {
  if (!element) {
    return false;
  }
  element.scrollIntoView?.({ block, behavior: 'smooth' });
  element.focus({ preventScroll: true });
  return true;
}

/** Scrolls to a section and focuses its heading. */
export function goToCaseSection(sectionId) {
  return reach(document.getElementById(`${caseSectionElementId(sectionId)}-heading`), 'start');
}

/** Scrolls to the element with `id` (a field of the form) and focuses it. */
export function goToCaseField(id) {
  return reach(document.getElementById(id), 'center');
}
