import { useCallback, useId, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { activityTitleText } from '@ethicapp/teacher-helpers/activity-title.js';
import { useActivityDocumentTitle } from '../../dashboard/page/useActivityDocumentTitle.js';
import { followTarget } from '../../designs/designLinks.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { activitiesApi as defaultActivitiesApi } from '../api/activitiesApi.js';
import { activitiesPageTarget, activityDashboardTarget } from '../model/activityLinks.js';
import { reportDownloads } from '../model/activityReports.js';
import { reportWindow } from './reportWindow.js';
import { REPORTS_STATUS, reportsSessionId, useActivityReports } from './useActivityReports.js';

function Checkbox({ checked, onChange, label, help = null }) {
  const id = useId();
  const helpId = `${id}-help`;

  return (
    <div className="form-check mb-3">
      <input
        id={id}
        className="form-check-input"
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        aria-describedby={help ? helpId : undefined}
      />
      <label className="form-check-label" htmlFor={id}>{label}</label>
      {help && <div id={helpId} className="form-text">{help}</div>}
    </div>
  );
}

// What follows the consent: the state of the item types' read, "include
// superseded", one responses download per item type and the chat transcript.
// As on the AngularJS page, a failed read keeps "include superseded" and the
// transcript.
function ReportDownloads({ sessionId, status, itemTypes }) {
  const { t } = useTranslation();
  const [includeSuperseded, setIncludeSuperseded] = useState(false);
  const downloads = useMemo(
    () => reportDownloads(sessionId, itemTypes, { includeSuperseded }),
    [sessionId, itemTypes, includeSuperseded]
  );

  return (
    <div className="activity-report-downloads">
      {status === REPORTS_STATUS.LOADING && (
        <p className="text-body-secondary" role="status">{t('activity_reports_loading')}</p>
      )}
      {status === REPORTS_STATUS.FAILED && (
        <div className="alert alert-danger" role="alert">{t('activity_reports_load_error')}</div>
      )}
      {status === REPORTS_STATUS.READY && itemTypes.length === 0 && (
        <p className="text-body-secondary">{t('activity_reports_no_items')}</p>
      )}
      {/* What phase restarts replaced (epic #1414, #1423), left out by default. */}
      <Checkbox
        checked={includeSuperseded}
        onChange={setIncludeSuperseded}
        label={t('activity_reports_include_superseded')}
        help={t('activity_reports_include_superseded_help')}
      />
      <div className="d-flex flex-wrap gap-2">
        {downloads.responses.map(({ itemType, labelKey, href }) => (
          <button
            key={itemType}
            type="button"
            className="btn btn-outline-secondary btn-sm"
            onClick={() => reportWindow.open(href)}
          >
            <i className="fa-solid fa-file-alt text-primary me-1" aria-hidden="true" />
            {/* activity_reports_item_type_semantic_differential, _rankable_list or _other */}
            {`${t('activity_reports_responses_button')}: ${t(labelKey)}`}
          </button>
        ))}
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm"
          onClick={() => reportWindow.open(downloads.chatTranscript.href)}
        >
          <i className="fa-solid fa-comments text-info me-1" aria-hidden="true" />
          {t('chat_log_button')}
        </button>
      </div>
    </div>
  );
}

/**
 * The reports page of activity `sessionId` (#1580, epic #1503), null for a
 * route id that is not one: the React port of the AngularJS
 * `#!/activities/:session_id/reports` (#1375). It only opens server URLs:
 * once the teacher accepts the notice, one responses download per item type
 * of the activity and the chat transcript (model/activityReports.js), with
 * "include superseded". The heading carries the activity's title when GET
 * /activities lists it.
 *
 * "Back" returns to the page before, usually the dashboard; without one, it
 * opens the activity's dashboard, or the Activities page for an invalid id.
 *
 * - `api`: activitiesApi, the page's by default.
 */
export function ActivityReports({ sessionId, api = defaultActivitiesApi }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { status, itemTypes, activity } = useActivityReports(sessionId, api);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const valid = status !== REPORTS_STATUS.INVALID;
  const title = activityTitleText(activity);

  useActivityDocumentTitle(activity);

  const goBack = useCallback(() => {
    if (window.history.length > 1) {
      window.history.back();
      return;
    }
    followTarget(valid ? activityDashboardTarget(sessionId) : activitiesPageTarget(), navigate);
  }, [navigate, sessionId, valid]);

  return (
    <div className="container-xl py-4 activity-reports">
      <header className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div className="text-break">
          <h2 className="h3 mb-1 text-primary">
            <i className="fa-solid fa-file-export me-2" aria-hidden="true" />
            {t('activity_reports_title')}
          </h2>
          {title && <p className="text-body-secondary mb-0">{title}</p>}
        </div>
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={goBack}>
          <i className="fa-solid fa-arrow-left me-1" aria-hidden="true" />
          {t('go_back')}
        </button>
      </header>
      <div className="card">
        <div className="card-body">
          <p>{t('activity_reports_notice')}</p>
          <Checkbox
            checked={consentAccepted}
            onChange={setConsentAccepted}
            label={t('activity_reports_consent_label')}
          />
          {!valid && (
            <div className="alert alert-warning mb-0" role="alert">{t('activity_reports_invalid_session')}</div>
          )}
          {valid && consentAccepted && (
            <ReportDownloads sessionId={sessionId} status={status} itemTypes={itemTypes} />
          )}
        </div>
      </div>
    </div>
  );
}

/** The route `activities/:id/reports` (#1580). */
export default function ActivityReportsPage() {
  const { id } = useParams();
  const sessionId = reportsSessionId(id);

  // Another activity gets a new read and a new consent.
  return <ActivityReports key={sessionId ?? 'none'} sessionId={sessionId} />;
}
