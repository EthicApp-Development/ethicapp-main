import { Link } from 'react-router';
import { useTranslation } from '../../i18n/useTranslation.js';
import CaseRowMenu from '../library/CaseRowMenu.jsx';

/**
 * The case view's actions (#1606, epic #1504), from caseViewModel: "New
 * design with this case" first, a link; then the primary action, a link for
 * "Imported · View copy" and a button otherwise ("Edit", "Replace PDF",
 * "Duplicate to edit", "Import"); then the "⋯" menu. "Open PDF" comes first
 * in it, a link that opens the case's PDF in a new tab (#1641), whenever the
 * case has a stored PDF. The author's menu goes on with the case's actions,
 * Delete last, set apart, and disabled with its reason when the case cannot
 * be deleted; another teacher's holds only "Open PDF". A menu with no
 * entries is not drawn.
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
        <Link to={newDesign.target} className="btn btn-outline-secondary case-view-new-design" data-action={newDesign.id}>
          <i className={newDesign.icon} aria-hidden="true" /> {t(newDesign.key)}
        </Link>
      )}
      {primary?.target && (
        <Link to={primary.target} className="btn btn-outline-secondary case-view-primary case-view-view-copy" data-action={primary.id}>
          <i className={primary.icon} aria-hidden="true" /> {t(primary.key)}
        </Link>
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
