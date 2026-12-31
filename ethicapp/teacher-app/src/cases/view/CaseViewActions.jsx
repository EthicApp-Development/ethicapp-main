import DesignLink from '../../designs/DesignLink.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import CaseRowMenu from '../library/CaseRowMenu.jsx';

/**
 * The case view's actions (#1606, epic #1504), from caseViewModel: "New
 * design with this case" first, a link; then the primary action, a link for
 * "Imported · View copy" and a button otherwise ("Edit", "Replace PDF",
 * "Duplicate to edit", "Import"); then the author's "⋯" menu, with Delete
 * last, set apart, and disabled with its reason when the case cannot be
 * deleted.
 *
 * - `view`: caseViewModel's `newDesign`, `primary` and `menu`;
 * - `busy`: an action is running, so the others wait;
 * - `onRun(action)`.
 */
export default function CaseViewActions({ view, busy, onRun }) {
  const { t } = useTranslation();
  const { newDesign, primary, menu } = view;

  return (
    <div className="case-view-actions">
      {newDesign && (
        <DesignLink target={newDesign.target} className="btn btn-outline-secondary case-view-new-design" data-action={newDesign.id}>
          <i className={newDesign.icon} aria-hidden="true" /> {t(newDesign.key)}
        </DesignLink>
      )}
      {primary?.target && (
        <DesignLink target={primary.target} className="btn btn-outline-secondary case-view-primary case-view-view-copy" data-action={primary.id}>
          <i className={primary.icon} aria-hidden="true" /> {t(primary.key)}
        </DesignLink>
      )}
      {primary && !primary.target && (
        <button type="button" className="btn btn-primary case-view-primary" data-action={primary.id} disabled={busy} onClick={() => onRun(primary)}>
          <i className={primary.icon} aria-hidden="true" /> {t(primary.key)}
        </button>
      )}
      {menu.length > 0 && (
        <CaseRowMenu label={t('cases_more_actions')} toggleClassName="" entries={menu} disabled={busy} onRun={onRun} />
      )}
    </div>
  );
}
