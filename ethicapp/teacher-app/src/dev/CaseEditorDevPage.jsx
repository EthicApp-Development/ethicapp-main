import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from '../i18n/useTranslation.js';
import { defaultLanguageCode } from '../designs/create/newDesignForm.js';
import CaseEditorBar from '../cases/editor/CaseEditorBar.jsx';
import CaseForm from '../cases/editor/CaseForm.jsx';
import { CASE_EDITOR_SERVICES } from '../cases/editor/caseEditorServices.js';
import {
  CASE_FORM_MODES,
  caseFormData,
  caseFormFromCase,
  caseSharingFields,
  emptyCaseForm,
  isCaseLocked
} from '../cases/editor/caseForm.js';
import { useCaseForm } from '../cases/editor/useCaseForm.js';
import { useCaseFormOptions } from '../cases/editor/useCaseFormOptions.js';

// A development-only page (#1607): /teacher/dev/case-editor, registered only
// when import.meta.env.DEV, so it is not in the production build. It draws
// the case form's sections (src/cases/editor/) on the stack's catalogs, to
// compare them with docs/design/case-editor/ before the create and edit
// pages (#1608) mount them:
//
// - /teacher/dev/case-editor: the create form;
// - ?caseId=42: the edit form of the teacher's case 42;
// - &locked=1: that case as if an activity had used it.
//
// "Save" checks the form and shows what the page would send, without
// sending it: the case is never created or changed here. Its own text is
// English and not translated because it never ships.

function shownPayload(form, locked) {
  if (locked) {
    return { request: 'PATCH /cases/:id/sharing', body: caseSharingFields(form) };
  }
  const data = caseFormData(form);
  return {
    request: 'casesApi.create / casesApi.update',
    body: { ...data, pdf: data.pdf ? { name: data.pdf.name, size: data.pdf.size } : null }
  };
}

function DevCaseForm({ mode, caseItem, locked, options, services, initialValue }) {
  const form = useCaseForm({
    initialValue,
    mode,
    locked,
    analysisOffered: (options.analysisServices?.length ?? 0) > 0
  });
  const [payload, setPayload] = useState(null);

  const save = () => {
    const value = form.requestSave();
    setPayload(value ? shownPayload(value, locked) : null);
  };
  const cancel = () => {
    form.reset(form.initialValue);
    setPayload(null);
  };

  return (
    <>
      <CaseEditorBar form={form} title={caseItem?.title ?? ''} caseId={caseItem?.id ?? null} onSave={save} onCancel={cancel} />
      <CaseForm form={form} options={options} services={services} caseItem={caseItem} onSave={save} onCancel={cancel} />
      {payload && (
        <section className="card mb-4" aria-labelledby="case-editor-dev-payload">
          <div className="card-body">
            <h2 id="case-editor-dev-payload" className="h6">{`What the page would send: ${payload.request}`}</h2>
            <pre className="mb-0 small" data-testid="case-editor-dev-payload">{JSON.stringify(payload.body, null, 2)}</pre>
          </div>
        </section>
      )}
    </>
  );
}

function useDevCase(casesApi, caseId) {
  const [loaded, setLoaded] = useState({ caseId: null, caseItem: null, error: null });

  useEffect(() => {
    if (!caseId) {
      return undefined;
    }
    let active = true;
    casesApi.byId(caseId)
      .then((caseItem) => active && setLoaded({ caseId, caseItem, error: null }))
      .catch((error) => active && setLoaded({ caseId, caseItem: null, error }));
    return () => {
      active = false;
    };
  }, [casesApi, caseId]);

  return loaded.caseId === caseId ? loaded : { caseId, caseItem: null, error: null };
}

/**
 * Props: `{ services }`, CASE_EDITOR_SERVICES or fakes for tests.
 */
export default function CaseEditorDevPage({ services = CASE_EDITOR_SERVICES }) {
  const { locale } = useTranslation();
  const [params] = useSearchParams();
  const caseId = Number(params.get('caseId')) || null;
  const mode = caseId ? CASE_FORM_MODES.EDIT : CASE_FORM_MODES.CREATE;
  const options = useCaseFormOptions({ services, locale, withAnalyses: mode === CASE_FORM_MODES.CREATE });
  const { caseItem, error } = useDevCase(services.casesApi, caseId);
  const locked = params.get('locked') === '1' || isCaseLocked(caseItem);

  if (error) {
    return <p className="alert alert-danger">{`Could not load case ${caseId}: ${error.message}`}</p>;
  }
  const waiting = !options.ready || (mode === CASE_FORM_MODES.EDIT && !caseItem)
    || (mode === CASE_FORM_MODES.CREATE && options.analysisServices === null);
  if (waiting) {
    return <p className="text-body-secondary">Loading the case form…</p>;
  }

  const initialValue = mode === CASE_FORM_MODES.EDIT
    ? caseFormFromCase(caseItem, { profile: options.profile })
    : emptyCaseForm({ languageCode: defaultLanguageCode(options.languages, locale, 'es_CL') });
  return (
    <DevCaseForm
      key={`${mode}-${caseId}-${locked}`}
      mode={mode}
      caseItem={caseItem}
      locked={locked}
      options={options}
      services={services}
      initialValue={initialValue}
    />
  );
}
