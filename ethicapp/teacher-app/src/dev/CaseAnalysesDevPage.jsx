import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { casesApi as defaultCasesApi } from '../cases/api/casesApi.js';
import CaseAnalysisTabs from '../cases/analyses/CaseAnalysisTabs.jsx';
import { CASE_TAB_RIGHTS, CASE_TAB_TEXT } from '../cases/analyses/caseTabs.js';
import { TEACHER_CATALOGS } from '../i18n/catalogs.js';

// A development-only page (#1605): /teacher/dev/cases/:id/analyses,
// registered only when import.meta.env.DEV, so it is not in the production
// build. It mounts the case view's analysis tabs (src/cases/analyses/) for
// one of the teacher's cases, between stand-ins for the case text and the
// rights, until the React case view (#1606) mounts them, so that adding,
// generating, editing and removing analyses can be checked on the Compose
// stack (its mock AI Additions service offers "Análisis de prueba"). The
// tabs can be shown in either language without changing the profile's. Its
// own text is English and not translated because it never ships.

const LOCALES = Object.freeze(['es_CL', 'en_US']);

export default function CaseAnalysesDevPage({ casesApi = defaultCasesApi, apis }) {
  const { id } = useParams();
  const caseId = Number(id);
  const [caseItem, setCaseItem] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [isCreator, setIsCreator] = useState(true);
  const [locale, setLocale] = useState('es_CL');
  const [activeTab, setActiveTab] = useState(CASE_TAB_TEXT);
  const [notices, setNotices] = useState([]);

  useEffect(() => {
    let active = true;
    casesApi.byId(caseId).then(
      (found) => {
        if (active) {
          setCaseItem(found);
        }
      },
      (error) => {
        if (active) {
          setLoadError(String(error?.message ?? error));
        }
      }
    );
    return () => {
      active = false;
    };
  }, [caseId, casesApi]);

  const language = useMemo(() => ({ locale, t: createCatalogTranslator(TEACHER_CATALOGS, locale, 'en_US') }), [locale]);
  const fixedTabs = {
    leadingTabs: [{
      key: CASE_TAB_TEXT,
      label: language.t('case_analysis_tab_case_text'),
      icon: 'fa-solid fa-book',
      keepMounted: true,
      content: <p className="text-body-secondary">The case text goes here (sub-issue 06).</p>
    }],
    trailingTabs: [{
      key: CASE_TAB_RIGHTS,
      label: language.t('case_view_tab_rights'),
      content: <p className="text-body-secondary">The case&apos;s rights go here (sub-issue 06).</p>
    }]
  };

  const handleRemoved = ({ serviceId, title }) => {
    setNotices((previous) => [
      `${new Date().toISOString()} ${language.t('case_analysis_remove_notice', { title })} (${serviceId})`,
      ...previous
    ]);
  };

  return (
    <div className="container-fluid py-4">
      <h1 className="h4">Case analysis tabs test page</h1>
      <p className="text-body-secondary small">
        Development only. Open one of your cases, then add, generate, edit and remove its analyses as its view will.
      </p>

      <section className="mb-3">
        <h2 className="h6">Case {caseId}</h2>
        <p className="small mb-2" data-testid="case-title">
          {caseItem ? caseItem.title : (loadError ? `Could not load the case: ${loadError}` : 'Loading...')}
        </p>
        <div className="d-flex flex-wrap align-items-center gap-3 small">
          <div className="form-check form-switch">
            <input
              id="dev-case-creator"
              className="form-check-input"
              type="checkbox"
              checked={isCreator}
              onChange={(event) => setIsCreator(event.target.checked)}
            />
            <label className="form-check-label" htmlFor="dev-case-creator">I created this case</label>
          </div>
          <label className="d-flex align-items-center gap-2" htmlFor="dev-case-locale">
            Language
            <select
              id="dev-case-locale"
              className="form-select form-select-sm w-auto"
              value={locale}
              onChange={(event) => setLocale(event.target.value)}
            >
              {LOCALES.map((code) => <option key={code} value={code}>{code}</option>)}
            </select>
          </label>
          <span>Open tab: <code data-testid="active-tab">{activeTab}</code></span>
        </div>
      </section>

      <I18nContext.Provider value={language}>
        <CaseAnalysisTabs
          caseId={caseId}
          isCreator={isCreator}
          {...fixedTabs}
          activeTab={activeTab}
          onActiveTabChange={setActiveTab}
          onAnalysisRemoved={handleRemoved}
          {...(apis ? { apis } : {})}
        />
      </I18nContext.Provider>

      <section className="mt-3">
        <h2 className="h6">Notices</h2>
        {notices.length === 0 ? (
          <p className="small text-body-secondary">No notice yet.</p>
        ) : (
          <ul className="small list-unstyled" data-testid="notices">
            {notices.map((notice) => <li key={notice}>{notice}</li>)}
          </ul>
        )}
      </section>
    </div>
  );
}
