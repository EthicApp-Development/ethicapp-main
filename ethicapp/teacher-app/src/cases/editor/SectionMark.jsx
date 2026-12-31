import { useTranslation } from '../../i18n/useTranslation.js';
import { problemCountText } from './caseEditorText.js';

/**
 * What the index and the "Secciones" menu say of a section (#1607; frames
 * A, C, D and G): how many problems it has, 🔒 when a case in use locks it,
 * ✓ once a required section is complete, or "opcional".
 *
 * Props: `{ section }`, an entry of caseFormSections.
 */
export default function SectionMark({ section }) {
  const { t } = useTranslation();
  if (section.problemCount > 0) {
    return (
      <span className="case-editor-mark case-editor-mark-problems">
        <span className="case-editor-mark-dot" aria-hidden="true" />
        <span aria-hidden="true">{section.problemCount}</span>
        <span className="visually-hidden">{problemCountText(t, section.problemCount)}</span>
      </span>
    );
  }
  if (section.locked) {
    return (
      <span className="case-editor-mark case-editor-mark-locked">
        <i className="fa-solid fa-lock" aria-hidden="true" />
        <span className="visually-hidden">{t('case_editor_section_locked')}</span>
      </span>
    );
  }
  if (section.complete) {
    return (
      <span className="case-editor-mark case-editor-mark-complete">
        <i className="fa-solid fa-check" aria-hidden="true" />
        <span className="visually-hidden">{t('case_editor_section_complete')}</span>
      </span>
    );
  }
  if (section.optional) {
    return <span className="case-editor-mark case-editor-mark-optional">{t('case_editor_section_optional')}</span>;
  }
  return null;
}
