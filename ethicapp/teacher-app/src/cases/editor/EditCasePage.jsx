import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { API_ERROR_KINDS, isApiError } from '../../api/apiError.js';
import DesignLink from '../../designs/DesignLink.jsx';
import { followTarget } from '../../designs/designLinks.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { caseEditorTarget } from '../caseLinks.js';
import { casesListTarget } from '../library/casesListLocation.js';
import { duplicateFailureNotice } from '../model/index.js';
import { CASE_EDITOR_SERVICES } from './caseEditorServices.js';
import CaseEditorScreen from './CaseEditorScreen.jsx';
import { CASE_FORM_MODES, caseFormFromCase, isCaseLocked } from './caseForm.js';
import { useCaseEditorSave } from './useCaseEditorSave.js';
import { useCaseForm } from './useCaseForm.js';
import { useCaseFormOptions } from './useCaseFormOptions.js';
import { DOCUMENT_PROCESSING_POLL_MS, useDocumentProcessing } from './useDocumentProcessing.js';

const LOAD_STATES = Object.freeze({ LOADING: 'loading', READY: 'ready', NOT_FOUND: 'not-found', FAILED: 'failed' });

function caseIdOf(param) {
  const id = Number(param);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function isExpired(error) {
  return isApiError(error) && error.kind === API_ERROR_KINDS.EXPIRED;
}

// GET /cases/:id once; the server answers 404 for a case that does not exist
// or that the teacher may not read.
function useCaseToEdit(casesApi, caseId) {
  const [loaded, setLoaded] = useState({ state: LOAD_STATES.LOADING, caseItem: null });

  useEffect(() => {
    let active = true;
    casesApi.byId(caseId).then(
      (caseItem) => active && setLoaded({ state: LOAD_STATES.READY, caseItem }),
      (error) => {
        if (!active || isExpired(error)) {
          return;
        }
        const notFound = isApiError(error) && error.status === 404;
        if (!notFound) {
          console.error('[CaseEditor] Could not load the case.', error);
        }
        setLoaded({ state: notFound ? LOAD_STATES.NOT_FOUND : LOAD_STATES.FAILED, caseItem: null });
      }
    );
    return () => {
      active = false;
    };
  }, [casesApi, caseId]);

  return loaded;
}

function Message({ children }) {
  const { t } = useTranslation();
  return (
    <div className="container py-5 text-center case-editor-message">
      {children}
      <DesignLink target={casesListTarget()} className="btn btn-outline-primary btn-sm mt-3">
        <i className="fa-solid fa-arrow-left me-1" aria-hidden="true" />
        {t('cases_page_title')}
      </DesignLink>
    </div>
  );
}

function NotFound() {
  const { t } = useTranslation();
  return (
    <Message>
      <h1 className="h3">{t('resource_not_found')}</h1>
      <p>{t('resource_not_found_explanation')}</p>
    </Message>
  );
}

function EditCaseForm({ initialCase, options, services, pollIntervalMs }) {
  const navigate = useNavigate();
  const { casesApi } = services;
  const allowLeaveRef = useRef(false);
  const [caseItem, setCaseItem] = useState(initialCase);
  const [duplicating, setDuplicating] = useState(false);
  const form = useCaseForm({
    initialValue: caseFormFromCase(initialCase, { profile: options.profile }),
    mode: CASE_FORM_MODES.EDIT,
    locked: isCaseLocked(caseItem)
  });

  // The case again, for its PDF's pages and state, its visibility and its
  // public designs, which a save or the rendering changed. The form keeps
  // what the teacher typed.
  const reload = useCallback(() => {
    casesApi.byId(initialCase.id).then(setCaseItem, (error) => {
      if (!isExpired(error)) {
        console.error('[CaseEditor] Could not load the case again.', error);
      }
    });
  }, [casesApi, initialCase.id]);

  const documentProcessing = useDocumentProcessing({
    casesApi,
    caseItem,
    onSettled: reload,
    intervalMs: pollIntervalMs
  });
  const editor = useCaseEditorSave({
    form,
    casesApi,
    caseItem,
    onSaved(result) {
      // The saved visibility, before the case is read again, so that
      // another save compares with it.
      if (typeof result?.visibility === 'string') {
        setCaseItem((current) => ({ ...current, visibility: result.visibility }));
      }
      reload();
    }
  });

  const duplicate = async () => {
    setDuplicating(true);
    try {
      const copy = await casesApi.duplicate(caseItem.id);
      followTarget(caseEditorTarget(copy.id), navigate);
    } catch (error) {
      if (!isExpired(error)) {
        console.error('[CaseEditor] Could not duplicate the case.', error);
        editor.showNotice(duplicateFailureNotice());
      }
    } finally {
      setDuplicating(false);
    }
  };

  return (
    <CaseEditorScreen
      form={form}
      options={options}
      services={services}
      editor={editor}
      caseItem={caseItem}
      documentProcessing={documentProcessing}
      onCancel={() => followTarget(casesListTarget(), navigate)}
      onDuplicate={form.locked ? duplicate : null}
      duplicating={duplicating}
      allowLeaveRef={allowLeaveRef}
    />
  );
}

function CaseEditorForId({ caseId, services, pollIntervalMs }) {
  const { t, locale } = useTranslation();
  const options = useCaseFormOptions({ services, locale });
  const loaded = useCaseToEdit(services.casesApi, caseId);

  if (loaded.state === LOAD_STATES.NOT_FOUND) {
    return <NotFound />;
  }
  if (loaded.state === LOAD_STATES.FAILED) {
    return <Message><p className="alert alert-danger" role="alert">{t('case_editor_load_failed')}</p></Message>;
  }
  if (loaded.state === LOAD_STATES.LOADING || !options.ready) {
    return <p className="text-body-secondary case-editor-loading" role="status">{t('loading')}</p>;
  }
  return (
    <EditCaseForm initialCase={loaded.caseItem} options={options} services={services} pollIntervalMs={pollIntervalMs} />
  );
}

/**
 * A case's editor (#1608, epic #1504) at /teacher/cases/:id/edit: the port of
 * the AngularJS `#!/cases/:id/edit` (CasesController, cases.edit.html), on
 * the form of sub-issue 07 (#1607) in the layout docs/design/case-editor/
 * settled. It shows the stored PDF with the state of its page images, read
 * again while they are being rendered. "Guardar cambios" saves (asking first
 * when the case becomes public) and stays on the form with "Caso
 * actualizado" (decision of 2026-12-31). A case an activity has used saves
 * only its visibility, rights and license, through PATCH
 * /cases/:id/sharing, and offers "Duplicar para editar". Leaving with
 * unsaved changes asks first. An unknown case, or one the teacher may not
 * read, shows the not-found page.
 *
 * - `services`: CASE_EDITOR_SERVICES, or fakes for tests; `pollIntervalMs`
 *   for tests.
 */
export default function EditCasePage({
  services = CASE_EDITOR_SERVICES,
  pollIntervalMs = DOCUMENT_PROCESSING_POLL_MS
}) {
  const { id } = useParams();
  const caseId = caseIdOf(id);
  if (caseId === null) {
    return <NotFound />;
  }
  // "Duplicar para editar" opens the copy on this route: a new case, a new form.
  return <CaseEditorForId key={caseId} caseId={caseId} services={services} pollIntervalMs={pollIntervalMs} />;
}
