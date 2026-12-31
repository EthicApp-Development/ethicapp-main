import { casePublicationSummary } from '../../cases/model/casePublication.js';
import { useEffect, useId, useState } from 'react';
import ModalDialog from '../../dashboard/corrections/ModalDialog.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import { casesApi as defaultCasesApi } from '../../cases/api/casesApi.js';
import { designsApi as defaultDesignsApi } from '../api/designsApi.js';
import { casePageTarget } from '../designLinks.js';
import CaseRightsFields from './CaseRightsFields.jsx';
import {
  VISIBILITY_OPTIONS,
  initialSharingForm,
  missingSharingFields,
  publishesCase,
  withRightsStatus
} from './caseSharingForm.js';
import { reactHref } from '../../shell/navigation.js';

function useCaseAndLicenses(caseId, { casesApi, designsApi }) {
  const [state, setState] = useState({ status: 'loading', caseItem: null, licenses: [] });

  useEffect(() => {
    let active = true;
    Promise.all([casesApi.byId(caseId), designsApi.licenses()])
      .then(([caseItem, licenses]) => {
        if (active) setState({ status: 'ready', caseItem, licenses });
      })
      .catch((error) => {
        console.error('[CasePublicationDialog] Could not load the case or the licenses.', error);
        if (active) setState({ status: 'failed', caseItem: null, licenses: [] });
      });
    return () => {
      active = false;
    };
  }, [caseId, casesApi, designsApi]);

  return state;
}

function CaseSummary({ caseItem }) {
  const { t } = useTranslation();
  const summary = casePublicationSummary(caseItem);

  return (
    <div className="design-share-case-summary">
      <h3 className="h6 mb-1">{summary.title}</h3>
      <ul className="list-unstyled small mb-0">
        {summary.authors && <li>{t('author')}: {summary.authors}</li>}
        {summary.languageCode && <li>{t('language')}: {summary.languageCode}</li>}
        <li>{t('visibility')}: {t(summary.visibilityKey)}</li>
        {summary.tags.length > 0 && (
          <li>
            {t('semantic_tags')}:{' '}
            {summary.tags.map((tag) => (
              <span key={tag.id} className="badge text-bg-light border me-1" title={tag.categoryLabel || tag.categoryCode}>
                {tag.label}
              </span>
            ))}
          </li>
        )}
      </ul>
    </div>
  );
}

function SharingForm({ formId, caseItem, licenses, onSubmit }) {
  const { t } = useTranslation();
  const [form, setForm] = useState(() => initialSharingForm(caseItem));
  const [attempted, setAttempted] = useState(false);
  const [notPublic, setNotPublic] = useState(false);
  const visibilityId = `${formId}-visibility`;
  const visibilityHelpId = `${formId}-visibility-help`;

  const change = (name, value) => setForm((current) => ({ ...current, [name]: value }));

  const submit = (event) => {
    event.preventDefault();
    setAttempted(true);
    setNotPublic(false);
    if (missingSharingFields(form).length > 0) {
      return;
    }
    if (!publishesCase(form)) {
      setNotPublic(true);
      return;
    }
    onSubmit(form);
  };

  return (
    <form id={formId} noValidate onSubmit={submit}>
      <fieldset className="mb-3">
        <legend className="h6">{t('ethical_case_language_and_visibility')}</legend>
        <label className="form-label" htmlFor={visibilityId}>
          {t('visibility')}<span className="text-danger" aria-hidden="true"> *</span>
        </label>
        <select
          id={visibilityId}
          className="form-select"
          value={form.visibility}
          required
          aria-describedby={visibilityHelpId}
          onChange={(event) => change('visibility', event.target.value)}
        >
          {VISIBILITY_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
          ))}
        </select>
        <div id={visibilityHelpId} className="form-text">{t('case_visibility_public_help')}</div>
      </fieldset>

      <fieldset>
        <legend className="h6">{t('ethical_case_rights_and_license')}</legend>
        <CaseRightsFields
          idPrefix={formId}
          form={form}
          licenses={licenses}
          showErrors={attempted}
          onChange={change}
          onRightsStatusChange={(value) => setForm((current) => withRightsStatus(current, value))}
        />
      </fieldset>

      {notPublic && (
        <div className="alert alert-warning mb-0" role="alert">{t('case_publication_settings_not_public')}</div>
      )}
    </form>
  );
}

/**
 * The case publication dialog (#1553, epic #1505), a port of the AngularJS
 * one (services/design-publication.service.js, #942, #1009): sharing a
 * design whose case is private first asks to publish the case. It shows
 * which case it is, its visibility, license and rights, and what the Cases
 * page says before a case becomes public (#939, epic #923): teachers who use
 * a public case in their designs keep reading it, even if it is made
 * private later.
 *
 * - `caseItem`: the design's case, `{ id, ... }`; the dialog reads it again
 *   (GET /cases/:id) with the licenses (GET /licenses).
 * - `onSubmit(sharing)`: the fields to save, once the form makes the case
 *   public with a license. The caller saves them.
 * - `onCancel()`.
 */
export default function CasePublicationDialog({
  caseItem,
  onSubmit,
  onCancel,
  casesApi = defaultCasesApi,
  designsApi = defaultDesignsApi
}) {
  const { t } = useTranslation();
  const formId = useId();
  const loaded = useCaseAndLicenses(caseItem.id, { casesApi, designsApi });
  const ready = loaded.status === 'ready';

  const footer = (
    <>
      <button type="button" className="btn btn-outline-secondary" onClick={onCancel}>{t('cancel')}</button>
      <button type="submit" className="btn btn-primary" form={formId} disabled={!ready}>
        {t('save_and_publish_design')}
      </button>
    </>
  );

  return (
    <ModalDialog
      title={t('case_publication_settings_modal_title')}
      onCancel={onCancel}
      footer={footer}
      className="design-share-case-dialog"
    >
      <p>{t('case_publication_settings_modal_intro')}</p>
      <div className="alert alert-warning design-share-case-notice">
        <p className="mb-1">{t('case_publication_notice_body')}</p>
        <p className="mb-0">{t('case_publication_notice_private_later')}</p>
      </div>

      {loaded.status === 'loading' && <p className="text-body-secondary" role="status">{t('loading')}</p>}
      {loaded.status === 'failed' && (
        <div className="alert alert-danger" role="alert">{t('designs_share_case_load_failed')}</div>
      )}
      {ready && (
        <>
          <p>
            {/* The case page (casePageTarget), opened in a new tab. */}
            <a
              href={reactHref(casePageTarget(loaded.caseItem.id))}
              className="btn btn-outline-secondary btn-sm"
              target="_blank"
              rel="noopener noreferrer"
            >
              <i className="fa fa-external-link" aria-hidden="true" /> {t('open_case_in_new_tab')}
            </a>
          </p>
          <CaseSummary caseItem={loaded.caseItem} />
          <hr />
          <SharingForm formId={formId} caseItem={loaded.caseItem} licenses={loaded.licenses} onSubmit={onSubmit} />
        </>
      )}
    </ModalDialog>
  );
}
