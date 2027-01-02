import { useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { CASE_FORM_MODES } from '../../cases/editor/caseForm.js';
import CaseFormActions from '../../cases/editor/CaseFormActions.jsx';
import CaseFormState from '../../cases/editor/CaseFormState.jsx';
import CaseLeaveGuard from '../../cases/editor/CaseLeaveGuard.jsx';
import EditorBarLayout from '../../cases/editor/EditorBarLayout.jsx';
import ProblemSummary from '../../cases/editor/ProblemSummary.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import { ShellDataContext } from '../../shell/ShellDataContext.js';
import { DESIGN_REFUSAL_CODES, isDesignRefusal } from '../api/designRefusals.js';
import { designEditorTarget, designsLibraryTarget } from '../designLinks.js';
import { DESIGNS_AREA_SERVICES } from '../library/libraryServices.js';
import AfterCreatingNote from './AfterCreatingNote.jsx';
import NewDesignCaseSection from './NewDesignCaseSection.jsx';
import NewDesignDataSection from './NewDesignDataSection.jsx';
import {
  NEW_DESIGN_FIELD_IDS,
  NEW_DESIGN_LANGUAGE_SOURCES,
  newDesignFields,
  newDesignLanguage
} from './newDesignForm.js';
import { useCasePreselection } from './useCasePreselection.js';
import './new-design-page.scss';

const PROBLEM_HEADING_KEYS = Object.freeze({
  one: 'design_create_problems_heading_one',
  other: 'design_create_problems_heading_other'
});

// The title is the one field that can be missing: the language has a value
// once it is no longer pending, and the case and the tags are optional.
const TITLE_PROBLEM = Object.freeze({
  id: 'title',
  fieldId: NEW_DESIGN_FIELD_IDS.title,
  labelKey: 'design_title_input_label',
  messageKey: 'design_title_required_error'
});

// The languages a design may be written in, and whether their load is over
// (answered or failed).
function useLanguages(designsApi) {
  const [state, setState] = useState({ languages: [], loaded: false });

  useEffect(() => {
    let active = true;
    designsApi.languages()
      .then((list) => {
        if (active) setState({ languages: list, loaded: true });
      })
      .catch((error) => {
        console.error('[NewDesignPage] Could not load the languages.', error);
        if (active) setState({ languages: [], loaded: true });
      });
    return () => {
      active = false;
    };
  }, [designsApi]);

  return state;
}

// The teacher's id, to tell their cases from other teachers'.
function useTeacherId() {
  const shellData = useContext(ShellDataContext);
  const [teacherId, setTeacherId] = useState(null);

  useEffect(() => {
    let active = true;
    shellData.loadProfile()
      .then((profile) => {
        if (active) setTeacherId(profile?.id ?? null);
      })
      .catch((error) => console.warn('[NewDesignPage] Could not load the profile.', error));
    return () => {
      active = false;
    };
  }, [shellData]);

  return teacherId;
}

// Whether the browser's history holds an earlier entry of the teacher app,
// where "Cancelar" returns (react-router keeps its index in history.state).
function hasEarlierEntry() {
  return Number(window.history.state?.idx) > 0;
}

/**
 * Creating a design at /teacher/designs/new (#1553; rebuilt by #1644 from
 * docs/design/design-create/ and its decisions of 2027-01-01): a short page
 * in the case editor's style. The editor bar ("← Diseños", "Crear diseño",
 * the form's state, "Cancelar" and "Crear diseño"), the "Caso" card (the
 * inline search or the chosen case's preview), the "Título, idioma y
 * etiquetas" card, the actions again, and "Después de crear" beside the
 * form.
 *
 * - The case is optional; `?caseId=` preselects one (#1019) and the title
 *   takes the focus once it loads, or a warning says why it was not chosen.
 * - The language follows the chosen case until the teacher picks one by
 *   hand, else the profile's (newDesignLanguage). Until the languages list
 *   and the UI locale are known, the field says it is loading and creating
 *   waits, so it never shows a language the teacher did not choose (#1654).
 * - "Crear diseño" without a title creates nothing: the problem summary
 *   takes the focus and the bar counts the problems.
 * - Leaving with a case chosen or anything typed asks first
 *   (CaseLeaveGuard); the case of the address and the language's default do
 *   not count.
 * - Creating opens the editor in place of this page in the history, so
 *   Back from the editor returns to where the teacher started.
 *
 * - `services`: the API modules (library/libraryServices.js), for tests.
 */
export default function NewDesignPage({ services = DESIGNS_AREA_SERVICES }) {
  const { t, locale, localeSettled } = useTranslation();
  const navigate = useNavigate();
  const { designsApi, casesApi, tagsApi } = services;
  const preselection = useCasePreselection(casesApi);
  const { languages, loaded: languagesLoaded } = useLanguages(designsApi);
  const teacherId = useTeacherId();
  const allowLeaveRef = useRef(false);
  const summaryRef = useRef(null);
  const titleFocused = useRef(false);

  const [title, setTitle] = useState('');
  const [tags, setTags] = useState([]);
  const [chosenLanguage, setChosenLanguage] = useState(null);
  // The teacher's own choice of case, once they pick or remove one; until
  // then, the URL's preselection.
  const [caseChoice, setCaseChoice] = useState(null);
  const [caseNoticeKey, setCaseNoticeKey] = useState(null);
  const [attempted, setAttempted] = useState(false);
  const [summaryFocus, setSummaryFocus] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const selectedCase = caseChoice ? caseChoice.caseItem : preselection.caseItem;
  const shownNoticeKey = caseChoice ? caseNoticeKey : (caseNoticeKey ?? preselection.errorKey);
  const language = newDesignLanguage({
    chosenCode: chosenLanguage,
    caseItem: selectedCase,
    languages,
    languagesLoaded,
    uiLocale: locale,
    // Undefined outside TeacherI18nProvider, which counts as settled.
    localeSettled: localeSettled !== false
  });
  const languagePending = language.source === NEW_DESIGN_LANGUAGE_SOURCES.PENDING;
  const waiting = preselection.loading || languagePending;
  const problems = title.trim() === '' ? [TITLE_PROBLEM] : [];
  const shownProblems = attempted ? problems : [];
  const caseChanged = caseChoice !== null && (caseChoice.caseItem?.id ?? null) !== (preselection.caseItem?.id ?? null);
  const dirty = title.trim() !== '' || tags.length > 0 || chosenLanguage !== null || caseChanged;
  const focusSummary = () => setSummaryFocus((count) => count + 1);
  const formState = { mode: CASE_FORM_MODES.CREATE, shownProblems, dirty, focusSummary };

  useEffect(() => {
    if (summaryFocus > 0) {
      summaryRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
      summaryRef.current?.focus({ preventScroll: true });
    }
  }, [summaryFocus]);

  // With the case of the address settled, the title is the field left.
  useEffect(() => {
    if (!titleFocused.current && !preselection.loading && preselection.caseItem) {
      titleFocused.current = true;
      document.getElementById(NEW_DESIGN_FIELD_IDS.title)?.focus();
    }
  }, [preselection.loading, preselection.caseItem]);

  const chooseCase = (caseItem) => {
    setCaseChoice({ caseItem: caseItem ?? null });
    setCaseNoticeKey(null);
  };

  const cancel = () => {
    if (hasEarlierEntry()) {
      navigate(-1);
    } else {
      navigate(designsLibraryTarget());
    }
  };

  const submit = async () => {
    if (waiting || saving) {
      return;
    }
    if (problems.length > 0) {
      setAttempted(true);
      focusSummary();
      return;
    }
    setSaving(true);
    setFailed(false);
    setCaseNoticeKey(null);
    try {
      const fields = newDesignFields({ title, caseItem: selectedCase, tags, languageCode: language.code });
      const { id } = await designsApi.create(fields);
      // The editor takes this page's place in the history (decision 8), and
      // nothing is left to lose.
      allowLeaveRef.current = true;
      navigate(designEditorTarget(id), { replace: true });
    } catch (error) {
      console.error('[NewDesignPage] Could not create the design.', error);
      // The case can no longer be pointed at (#924): say so and clear it, so
      // the teacher can pick another one or create the design without one.
      if (isDesignRefusal(error, DESIGN_REFUSAL_CODES.CASE_NOT_AVAILABLE)) {
        setCaseChoice({ caseItem: null });
        setCaseNoticeKey('save_design_case_not_available');
      } else {
        setFailed(true);
      }
      setSaving(false);
    }
  };

  const actionProps = {
    mode: CASE_FORM_MODES.CREATE,
    saveKey: 'design_create_submit',
    saving,
    disabled: waiting,
    onSave: submit,
    onCancel: cancel
  };

  return (
    <div className="case-editor-page new-design-page">
      <EditorBarLayout
        backTo={designsLibraryTarget()}
        backLabel={t('designs_page_title')}
        title={t('design_create_page_title')}
        state={<CaseFormState form={formState} saving={saving} />}
      >
        <CaseFormActions {...actionProps} />
      </EditorBarLayout>
      <div className="case-editor-layout">
        {/* Only the buttons create: Enter in a search field must not. */}
        <form className="case-editor-form" noValidate onSubmit={(event) => event.preventDefault()}>
          <ProblemSummary problems={shownProblems} summaryRef={summaryRef} headingKeys={PROBLEM_HEADING_KEYS} />
          {failed && <div className="alert alert-danger" role="alert">{t('designs_create_failed')}</div>}
          <NewDesignCaseSection
            selectedCase={selectedCase}
            fromCaseView={!caseChoice && Boolean(preselection.caseItem)}
            loading={preselection.loading}
            noticeKey={shownNoticeKey}
            onRetry={preselection.retry}
            onSelect={chooseCase}
            onClear={() => chooseCase(null)}
            casesApi={casesApi}
            languages={languages}
            teacherId={teacherId}
          />
          <NewDesignDataSection
            title={title}
            onTitleChange={setTitle}
            titleMessages={shownProblems.map((problem) => problem.messageKey)}
            language={language}
            onLanguageChange={setChosenLanguage}
            languages={languages}
            tags={tags}
            onTagsChange={setTags}
            searchTags={(query) => tagsApi.search(query, { scope: 'design', locale })}
          />
          <CaseFormActions {...actionProps} className="case-editor-actions-end" />
        </form>
        <AfterCreatingNote />
      </div>
      <CaseLeaveGuard when={dirty} allowLeaveRef={allowLeaveRef} bodyKey="design_create_leave_body" />
    </div>
  );
}
