import { useTranslation } from '../../i18n/useTranslation.js';
import { caseAuthorsText, isOtherTeachersCase, isSharedCase, languageNameOf, titleMatchParts } from './caseChoice.js';

/** "Privado" or "Compartido", with the case view's labels. */
export function CaseVisibilityBadge({ caseItem }) {
  const { t } = useTranslation();
  const shared = isSharedCase(caseItem);
  return (
    <span className={`badge rounded-pill design-case-badge${shared ? ' design-case-badge-shared' : ''}`}>
      {t(shared ? 'case_view_chip_shared' : 'case_view_chip_private')}
    </span>
  );
}

/** "De otro docente", for another teacher's case; nothing otherwise. */
export function OtherTeacherBadge({ caseItem, teacherId }) {
  const { t } = useTranslation();
  if (!isOtherTeachersCase(caseItem, teacherId)) {
    return null;
  }
  return <span className="badge rounded-pill design-case-badge">{t('design_create_case_other_teacher')}</span>;
}

/**
 * One case of the create page's case search (#1644, frame C): the title,
 * with what the teacher typed in bold, then its authors, its language,
 * "Privado" or "Compartido", and "De otro docente" for another teacher's
 * case.
 *
 * Props: `{ caseItem, query, languages, teacherId }`.
 */
export default function CaseResultRow({ caseItem, query = '', languages = [], teacherId = null }) {
  const authors = caseAuthorsText(caseItem);
  const language = languageNameOf(languages, caseItem.languageCode);
  return (
    <>
      <span className="design-case-result-title">
        {titleMatchParts(caseItem.title, query).map((part, index) => (
          part.match ? <strong key={index}>{part.text}</strong> : <span key={index}>{part.text}</span>
        ))}
      </span>
      <span className="design-case-meta">
        {authors && <span>{authors}</span>}
        {authors && language && <span aria-hidden="true">·</span>}
        {language && <span>{language}</span>}
        <CaseVisibilityBadge caseItem={caseItem} />
        <OtherTeacherBadge caseItem={caseItem} teacherId={teacherId} />
      </span>
    </>
  );
}
