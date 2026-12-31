import { useRef } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from '../../i18n/useTranslation.js';
import { defaultLanguageCode } from '../../designs/create/newDesignForm.js';
import { followTarget } from '../../designs/designLinks.js';
import { casePageTarget } from '../caseLinks.js';
import { casesListTarget } from '../library/casesListLocation.js';
import { CASE_EDITOR_SERVICES } from './caseEditorServices.js';
import CaseEditorScreen from './CaseEditorScreen.jsx';
import { CASE_FORM_MODES, emptyCaseForm } from './caseForm.js';
import { useCaseEditorSave } from './useCaseEditorSave.js';
import { useCaseForm } from './useCaseForm.js';
import { useCaseFormOptions } from './useCaseFormOptions.js';

function NewCaseForm({ options, services, initialValue }) {
  const navigate = useNavigate();
  const allowLeaveRef = useRef(false);
  const form = useCaseForm({
    initialValue,
    mode: CASE_FORM_MODES.CREATE,
    analysisOffered: (options.analysisServices?.length ?? 0) > 0
  });
  const editor = useCaseEditorSave({
    form,
    casesApi: services.casesApi,
    onCreated(created) {
      // The new case's view, where its pages and the analyses chosen appear
      // (decision of 2026-12-31, question 10). Nothing is left to lose.
      allowLeaveRef.current = true;
      followTarget(casePageTarget(created.id), navigate);
    }
  });

  return (
    <CaseEditorScreen
      form={form}
      options={options}
      services={services}
      editor={editor}
      onCancel={() => followTarget(casesListTarget(), navigate)}
      allowLeaveRef={allowLeaveRef}
    />
  );
}

/**
 * The new case page (#1608, epic #1504) at /teacher/cases/new: the port of
 * the AngularJS `#!/cases/new` (CasesController, cases.new.html), on the form
 * of sub-issue 07 (#1607) in the layout docs/design/case-editor/ settled.
 * It starts private, under the default license, in the page's language when
 * the catalog has it, and offers the case-scoped AI analyses once they load.
 * "Guardar" creates the case (asking first when it is public) and opens the
 * new case's view; "Cancelar" and "← Casos" go back to the library, asking
 * first when something was filled in.
 *
 * - `services`: CASE_EDITOR_SERVICES, or fakes for tests.
 */
export default function NewCasePage({ services = CASE_EDITOR_SERVICES }) {
  const { t, locale } = useTranslation();
  const options = useCaseFormOptions({ services, locale, withAnalyses: true });

  if (!options.ready) {
    return <p className="text-body-secondary case-editor-loading" role="status">{t('loading')}</p>;
  }
  // useCaseForm takes its starting value once, when the catalogs have loaded.
  const initialValue = emptyCaseForm({ languageCode: defaultLanguageCode(options.languages, locale, 'es_CL') });
  return <NewCaseForm options={options} services={services} initialValue={initialValue} />;
}
