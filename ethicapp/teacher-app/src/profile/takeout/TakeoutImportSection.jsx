import { useId, useMemo, useRef } from 'react';
import { formatTakeoutDate } from '@ethicapp/teacher-helpers/takeout.js';
import {
  TAKEOUT_IMPORT_STATE,
  takeoutImportErrorKey,
  takeoutImportProgress,
  takeoutImportStageKey,
  takeoutImportSummaryView
} from '@ethicapp/teacher-helpers/takeout-import.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { formatImportSize } from './importSizes.js';
import { createTakeoutImportController, takeoutImportView } from './takeoutImportController.js';
import { takeoutSectionServices } from './takeoutServices.js';
import { useSectionController } from './useSectionController.js';
import TakeoutImportSummary from './TakeoutImportSummary.jsx';
import TakeoutNotice from './TakeoutNotice.jsx';
import TakeoutProgressBar from './TakeoutProgressBar.jsx';

function UploadProgress({ percent, sent }) {
  const { t } = useTranslation();
  let message = t('takeout_import_upload_finishing');
  if (!sent) {
    message = percent === null
      ? t('takeout_import_uploading_unknown')
      : t('takeout_import_uploading', { percent });
  }
  return (
    <div className="takeout-import-uploading">
      <p className="mb-1">{message}</p>
      <TakeoutProgressBar percent={percent} striped={sent} label={t('takeout_import_upload_progress')} />
    </div>
  );
}

// The latest import's progress, failure or completion, once it is known.
function ImportStatus({ status, item, sizeValues }) {
  const { t, locale } = useTranslation();

  if (status === TAKEOUT_IMPORT_STATE.IN_PROGRESS) {
    const progress = takeoutImportProgress(item);
    const uploadedAt = formatTakeoutDate(item?.uploadedAt ?? null, locale);
    return (
      <div className="takeout-import-in-progress">
        <p className="mb-1">
          <span className="fa-solid fa-circle-notch fa-spin me-1" aria-hidden="true" />
          {t('takeout_import_in_progress')}
        </p>
        <p className="mb-1">
          <strong>{t(takeoutImportStageKey(item?.stage ?? null))}</strong>
          {progress.total !== null && <> · {t('takeout_import_items_progress', progress)}</>}
        </p>
        <TakeoutProgressBar percent={progress.percent} label={t('takeout_import_processing_progress')} />
        {uploadedAt && <p className="text-body-secondary">{t('takeout_import_uploaded_on')} <span>{uploadedAt}</span></p>}
      </div>
    );
  }
  if (status === TAKEOUT_IMPORT_STATE.FAILED) {
    return (
      <div className="takeout-import-failed">
        <p className="text-danger mb-1">
          {t('takeout_import_failed')} {t(takeoutImportErrorKey(item?.errorCode ?? null), sizeValues)}
        </p>
        {item?.errorEntryPath && (
          <p className="text-body-secondary">{t('takeout_import_error_entry')} <code>{item.errorEntryPath}</code></p>
        )}
      </div>
    );
  }
  if (status === TAKEOUT_IMPORT_STATE.COMPLETED) {
    const finishedAt = formatTakeoutDate(item?.finishedAt ?? null, locale);
    return (
      <p className="takeout-import-completed">
        {t('takeout_import_completed')}
        {finishedAt && <> {t('takeout_import_finished_on')} <span>{finishedAt}</span></>}
      </p>
    );
  }
  return null;
}

/**
 * "Import my data" (#1582, epic #1503), a port of the AngularJS
 * `takeout-import-section` component (epic #1460): the notice says what an
 * import adds and the package size limit; below it, the latest import's
 * progress, its failure or its summary, and the upload, offered when no
 * import runs, with the notice of a refused upload beside its buttons.
 * Status changes are announced politely; the summary is outside the live
 * region.
 *
 * Sub-issue 07 (#1583) mounts it on the React profile page; until then the
 * development route /teacher/dev/takeout shows it.
 * @param {{ services?: { takeoutApi: object, casesApi: object, designsApi: object } }} props
 *     The APIs (takeoutServices.js), for tests.
 */
export default function TakeoutImportSection({ services = takeoutSectionServices }) {
  const { t, locale } = useTranslation();
  const titleId = useId();
  const fileInput = useRef(null);
  const [state, controller] = useSectionController(() => createTakeoutImportController({ services }));
  const view = takeoutImportView(state);
  const item = state.import;
  const maxSize = formatImportSize(state.maxBytes, locale, t);
  const size = formatImportSize(state.selectedFile?.size ?? null, locale, t);
  const sizeValues = { maxSize, size };
  const summary = useMemo(
    () => takeoutImportSummaryView(item?.summary ?? null, state.archived),
    [item?.summary, state.archived]
  );
  const showStatus = view.settled && !state.uploading;

  function onFileChange(event) {
    controller.chooseFile(event.target.files?.[0] ?? null);
    // Choosing the same file again fires a change again.
    event.target.value = '';
  }

  return (
    <section className="takeout-import-section mb-4" aria-labelledby={titleId}>
      <h2 id={titleId} className="h5 mb-3">{t('takeout_import_title')}</h2>
      <div className="alert alert-info takeout-import-notice">
        <p>{t('takeout_import_notice_contents')}</p>
        <p className={state.maxBytes ? undefined : 'mb-0'}>{t('takeout_import_notice_activities')}</p>
        {Boolean(state.maxBytes) && <p className="mb-0">{t('takeout_import_notice_limit', sizeValues)}</p>}
      </div>

      <div className="takeout-import-status" role="status" aria-live="polite">
        {state.loading && <p className="text-body-secondary">{t('takeout_import_loading')}</p>}
        {state.loadFailed && <p className="text-danger">{t('takeout_import_load_error')}</p>}
        {state.uploading && <UploadProgress percent={state.uploadPercent} sent={view.uploadSent} />}
        {showStatus && <ImportStatus status={view.status} item={item} sizeValues={sizeValues} />}
      </div>

      {showStatus && view.status === TAKEOUT_IMPORT_STATE.COMPLETED && summary && (
        <TakeoutImportSummary summary={summary} />
      )}

      <div className="takeout-import-actions">
        {state.loadFailed && (
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={controller.load}>
            {t('takeout_import_reload')}
          </button>
        )}

        {view.canChooseFile && (
          <div className="takeout-import-upload">
            <input
              ref={fileInput}
              type="file"
              className="d-none"
              accept=".zip,application/zip"
              tabIndex={-1}
              aria-hidden="true"
              onChange={onFileChange}
            />
            <div className="d-flex flex-wrap gap-2">
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => fileInput.current?.click()}>
                <span className="fa-solid fa-file-zipper me-1" aria-hidden="true" />
                {t('takeout_import_choose_file')}
              </button>
              <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!view.canUpload} onClick={controller.upload}>
                <span className="fa-solid fa-upload me-1" aria-hidden="true" />
                {t('takeout_import_start')}
              </button>
            </div>
            {state.selectedFile && (
              <p className="form-text">
                {t('takeout_import_selected_file')} <span>{state.selectedFile.name}</span> (<span>{size}</span>)
              </p>
            )}
            {view.fileProblemKey && (
              <p className="text-danger mt-2" role="alert">{t(view.fileProblemKey, sizeValues)}</p>
            )}
          </div>
        )}

        <TakeoutNotice notice={state.notice} params={sizeValues} className="takeout-import-upload-notice mt-2" role="alert" />
      </div>
    </section>
  );
}
