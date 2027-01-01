import { useId } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { reactHref } from '../../shell/navigation.js';
import { casePageTarget } from '../designLinks.js';
import { caseAuthorsText, casePreviewFacts, languageNameOf } from './caseChoice.js';
import { CaseVisibilityBadge, OtherTeacherBadge } from './CaseResultRow.jsx';

/**
 * The chosen case on the create page (#1644, frames D, E and I of
 * docs/design/design-create/), in place of the search: its title, authors,
 * language, "Privado" or "Compartido", "De otro docente", its PDF's pages
 * and state, its tags and its material, what sharing the design will ask
 * of a private case or that another teacher's case cannot be edited, and
 * "Ver caso" (a new tab, so the form keeps its state), "Cambiar caso" and
 * "Quitar". Everything comes from the case as the search, GET /cases or GET
 * /cases/:id answer it.
 *
 * Props: `{ caseItem, languages, teacherId, kickerKey, onChange, onRemove,
 * disabled }`: `kickerKey`, the line above the title ("Caso elegido", or
 * "Elegido desde la vista del caso").
 */
export default function ChosenCasePreview({
  caseItem,
  languages = [],
  teacherId = null,
  kickerKey = 'design_create_case_chosen',
  onChange,
  onRemove,
  disabled = false
}) {
  const { t } = useTranslation();
  const kickerId = useId();
  const titleId = useId();
  const facts = casePreviewFacts(caseItem, { teacherId });
  const authors = caseAuthorsText(caseItem);

  return (
    <section className="design-case-preview" aria-labelledby={`${kickerId} ${titleId}`}>
      <span className="design-case-preview-icon" aria-hidden="true"><b>PDF</b></span>
      <div className="design-case-preview-body">
        <div className="design-case-preview-kicker" id={kickerId}>{t(kickerKey)}</div>
        <h3 className="design-case-preview-title" id={titleId}>{caseItem.title}</h3>
        {authors && <div className="design-case-meta">{authors}</div>}
        <div className="design-case-meta">
          <span>{languageNameOf(languages, caseItem.languageCode)}</span>
          <CaseVisibilityBadge caseItem={caseItem} />
          <OtherTeacherBadge caseItem={caseItem} teacherId={teacherId} />
          {facts.pdf && (
            <>
              {facts.pdf.pages && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{t(facts.pdf.pages.key, facts.pdf.pages.params)}</span>
                </>
              )}
              <span className={`badge rounded-pill design-case-pdf-state design-case-pdf-state-${facts.pdf.status}`}>
                {t(facts.pdf.labelKey)}
              </span>
            </>
          )}
        </div>
        {(facts.tags.length > 0 || facts.material.length > 0) && (
          <div className="design-case-meta">
            {facts.tags.length > 0 && <span>{t('design_create_case_tags', { tags: facts.tags.join(', ') })}</span>}
            {facts.tags.length > 0 && facts.material.length > 0 && <span aria-hidden="true">·</span>}
            {facts.material.length > 0 && (
              <span>{t('design_create_case_material', { material: facts.material.map((part) => t(part.key, part.params)).join(' · ') })}</span>
            )}
          </div>
        )}
        {!facts.shared && <p className="form-text mb-0">{t('design_create_case_private_note')}</p>}
        {facts.otherTeachers && <p className="form-text mb-0">{t('design_create_case_other_teacher_note')}</p>}
      </div>
      <div className="design-case-preview-actions">
        <a
          className="btn btn-outline-secondary btn-sm"
          href={reactHref(casePageTarget(caseItem.id))}
          target="_blank"
          rel="noopener noreferrer"
          title={t('open_case_in_new_tab')}
        >
          {t('case_editor_view_case')}
          <i className="fa-solid fa-arrow-up-right-from-square ms-1" aria-hidden="true" />
        </a>
        <button type="button" className="btn btn-outline-secondary btn-sm" disabled={disabled} onClick={onChange}>
          {t('design_create_case_change')}
        </button>
        <button type="button" className="btn btn-outline-danger btn-sm" disabled={disabled} onClick={onRemove}>
          {t('remove')}
        </button>
      </div>
    </section>
  );
}
