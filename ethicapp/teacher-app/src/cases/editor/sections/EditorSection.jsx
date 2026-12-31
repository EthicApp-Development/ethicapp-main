import { useTranslation } from '../../../i18n/useTranslation.js';
import { caseSectionElementId } from '../caseForm.js';

/** The red asterisk of a required field or section, which screen readers skip. */
export function RequiredMark() {
  return <span className="text-danger" aria-hidden="true"> *</span>;
}

/**
 * One section of the case form (frames A to J of docs/design/case-editor/):
 * a card named by its heading, which the index and the "Secciones" menu
 * focus, with a lock on a section a case in use cannot change and, at the
 * right of the heading, what the section counts (`aside`).
 *
 * Props: `{ sectionId, titleKey, required, locked, aside, children }`.
 */
export default function EditorSection({
  sectionId,
  titleKey,
  required = false,
  locked = false,
  aside = null,
  children
}) {
  const { t } = useTranslation();
  const id = caseSectionElementId(sectionId);
  return (
    <section
      id={id}
      className={`card case-editor-section${locked ? ' case-editor-section-locked' : ''}`}
      role="group"
      aria-labelledby={`${id}-heading`}
    >
      <div className="card-body">
        <div className="case-editor-section-head">
          <h2 id={`${id}-heading`} className="case-editor-section-title" tabIndex={-1}>
            {t(titleKey)}
            {required && !locked && <RequiredMark />}
          </h2>
          {aside}
          {locked && (
            <span className="case-editor-section-lock" title={t('case_editor_section_locked')}>
              <i className="fa-solid fa-lock" aria-hidden="true" />
              <span className="visually-hidden">{t('case_editor_section_locked')}</span>
            </span>
          )}
        </div>
        {children}
      </div>
    </section>
  );
}
