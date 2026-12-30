import { useId } from 'react';
import { formatTakeoutDate, formatTakeoutSize, TAKEOUT_STATE } from '@ethicapp/teacher-helpers/takeout.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { createTakeoutExportController, takeoutExportView } from './takeoutExportController.js';
import { takeoutApi as defaultTakeoutApi } from './takeoutApi.js';
import { useSectionController } from './useSectionController.js';
import TakeoutNotice from './TakeoutNotice.jsx';

// The status line of the latest request, once it is known.
function ExportStatus({ status, request, errorKey }) {
  const { t, locale } = useTranslation();
  const requestedAt = formatTakeoutDate(request?.requestedAt ?? null, locale);
  const expiresAt = formatTakeoutDate(request?.expiresAt ?? null, locale);
  const size = formatTakeoutSize(request?.sizeBytes ?? null, locale);

  switch (status) {
    case TAKEOUT_STATE.IN_PROGRESS:
      return (
        <p className="takeout-in-progress">
          <span className="fa-solid fa-circle-notch fa-spin me-1" aria-hidden="true" />
          {t('takeout_in_progress')}
          {requestedAt && <> {t('takeout_requested_on')} <span>{requestedAt}</span></>}
        </p>
      );
    case TAKEOUT_STATE.READY:
      return (
        <div className="takeout-ready">
          <p className="mb-1">
            {t('takeout_ready')}
            {expiresAt && <> {t('takeout_available_until')} <strong>{expiresAt}</strong></>}
          </p>
          {size && <p className="text-body-secondary">{t('takeout_size')} <span>{size}</span></p>}
        </div>
      );
    case TAKEOUT_STATE.FAILED:
      return <p className="text-danger takeout-failed">{t('takeout_failed')} {t(errorKey)}</p>;
    case TAKEOUT_STATE.EXPIRED:
      return <p className="takeout-expired">{t('takeout_expired')}</p>;
    default:
      return null;
  }
}

/**
 * "Download my data" (#1582, epic #1503), a port of the AngularJS
 * `takeout-section` component (epic #1296): the notice about what the
 * package holds, always shown, then the status of the latest request with its
 * action: request, wait, download, request again after a failure or once the
 * package expired. Status changes are announced politely.
 *
 * Sub-issue 07 (#1583) mounts it on the React profile page; until then the
 * development route /teacher/dev/takeout shows it.
 * @param {{ api?: object, now?: () => number }} props - The takeout API
 *     (takeoutApi.js) and the clock, for tests.
 */
export default function TakeoutExportSection({ api = defaultTakeoutApi, now = Date.now }) {
  const { t } = useTranslation();
  const titleId = useId();
  const [state, controller] = useSectionController(() => createTakeoutExportController({ api, now }));
  const view = takeoutExportView(state, now());
  const downloadUrl = state.request?.id === undefined || state.request?.id === null
    ? ''
    : api.downloadUrl(state.request.id);

  return (
    <section className="takeout-section mb-4" aria-labelledby={titleId}>
      <h2 id={titleId} className="h5 mb-3">{t('takeout_title')}</h2>
      <div className="alert alert-info takeout-notice">
        <p>{t('takeout_notice_contents')}</p>
        <p><strong>{t('takeout_notice_participants')}</strong></p>
        <p>{t('takeout_notice_responsibility')}</p>
        <p className="mb-0">{t('takeout_notice_retention')}</p>
      </div>

      <div className="takeout-status" role="status" aria-live="polite">
        {state.loading && <p className="text-body-secondary">{t('takeout_loading')}</p>}
        {state.loadFailed && <p className="text-danger">{t('takeout_load_error')}</p>}
        {view.settled && <ExportStatus status={view.status} request={state.request} errorKey={view.errorKey} />}
        <TakeoutNotice notice={state.notice} className="takeout-request-notice" />
      </div>

      <div className="takeout-actions d-flex flex-wrap gap-2">
        {state.loadFailed && (
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={controller.load}>
            {t('takeout_reload')}
          </button>
        )}
        {view.settled && view.status === TAKEOUT_STATE.READY && (
          <a className="btn btn-outline-secondary btn-sm" href={downloadUrl} download>
            <span className="fa-solid fa-download me-1" aria-hidden="true" />
            {t('takeout_download')}
          </a>
        )}
        {view.settled && view.status !== TAKEOUT_STATE.READY && view.status !== TAKEOUT_STATE.IN_PROGRESS && (
          <button
            type="button"
            className="btn btn-outline-secondary btn-sm"
            disabled={!view.canRequest}
            onClick={controller.requestPackage}
          >
            {t(view.requestLabelKey)}
          </button>
        )}
      </div>
    </section>
  );
}
