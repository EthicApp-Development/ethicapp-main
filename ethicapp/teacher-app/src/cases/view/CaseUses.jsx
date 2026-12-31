import DesignLink from '../../designs/DesignLink.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * "Where it is used" (#1606, epic #1504), `view.uses` of caseViewModel from
 * GET /cases/:id/uses: how many designs use the case, the teacher's designs
 * as links to their viewers, how many belong to other teachers, and, for a
 * private case that other teachers' designs keep reading, a notice (#939).
 * When the uses could not be loaded (`failed`), it says so.
 */
export default function CaseUses({ uses, failed }) {
  const { t } = useTranslation();

  return (
    <section className="case-view-uses" aria-label={t('case_view_uses_label')}>
      {failed && <p className="case-view-uses-failed text-body-secondary">{t('case_view_uses_failed')}</p>}
      {uses && (
        <p className="case-view-uses-line">
          <strong className="case-view-uses-summary">{t(uses.summary.key, uses.summary.params)}</strong>
          {uses.breakdown.length > 0 && (
            <span className="case-view-uses-breakdown">
              {' · '}
              {uses.breakdown.map((part) => t(part.key, part.params)).join(', ')}
            </span>
          )}
        </p>
      )}
      {uses?.designs.length > 0 && (
        <ul className="case-view-uses-designs">
          {uses.designs.map((design) => (
            <li key={design.id} className="case-view-uses-design">
              <DesignLink target={design.target} className="case-view-uses-link">
                {design.title || t('case_view_uses_untitled')}
              </DesignLink>
              {design.archived && <span className="case-view-uses-archived">{t('case_view_uses_design_archived')}</span>}
            </li>
          ))}
          {uses.othersTail && (
            <li className="case-view-uses-others">{t(uses.othersTail.key, uses.othersTail.params)}</li>
          )}
        </ul>
      )}
      {uses?.kept && (
        <p className="case-view-uses-kept">
          <i className="fa-solid fa-circle-info" aria-hidden="true" /> {t(uses.kept.key, uses.kept.params)}
        </p>
      )}
    </section>
  );
}
