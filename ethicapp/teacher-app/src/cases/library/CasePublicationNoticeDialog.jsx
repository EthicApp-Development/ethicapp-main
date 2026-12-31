import ModalDialog from '../../dashboard/corrections/ModalDialog.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * Asks a case's author to confirm its publication (#1604, epic #1504), as
 * the AngularJS dialog (services/case-publication-notice.service.js, #939):
 * teachers who use the case in their designs keep access to it, to its
 * document and to its pages, even if it is made private later, and making
 * it private later only stops new uses. The sharing switch opens it before
 * a case becomes public (case-share-switch.js).
 *
 * The designs area's CasePublicationDialog (designs/share/) says the same,
 * but edits the case's license and rights and saves them as part of sharing
 * a design; the switch only asks.
 *
 * - `onChoice(confirmed)`: true for "Make public"; false for "Cancel", the
 *   close button and Escape.
 */
export default function CasePublicationNoticeDialog({ onChoice }) {
  const { t } = useTranslation();

  const footer = (
    <>
      <button type="button" className="btn btn-outline-secondary case-publication-notice-cancel" onClick={() => onChoice(false)}>
        {t('cancel')}
      </button>
      <button type="button" className="btn btn-primary case-publication-notice-confirm" onClick={() => onChoice(true)}>
        {t('case_publication_notice_confirm')}
      </button>
    </>
  );

  return (
    <ModalDialog title={t('case_publication_notice_title')} onCancel={() => onChoice(false)} footer={footer} className="case-publication-notice">
      <p>{t('case_publication_notice_body')}</p>
      <p className="mb-0">{t('case_publication_notice_private_later')}</p>
    </ModalDialog>
  );
}
