import { useEffect, useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from '../../i18n/useTranslation.js';
import { DESIGN_REFUSAL_CODES, isDesignRefusal } from '../api/designRefusals.js';
import DesignLink from '../DesignLink.jsx';
import { designEditorTarget, designsLibraryTarget, followTarget, newCaseTarget } from '../designLinks.js';
import { DESIGNS_AREA_SERVICES } from '../library/libraryServices.js';
import CaseSearchSelector from './CaseSearchSelector.jsx';
import { defaultLanguageCode, newDesignFields } from './newDesignForm.js';
import TagSelector from './TagSelector.jsx';
import { useCasePreselection } from './useCasePreselection.js';
import './new-design-page.scss';

function useLanguages(designsApi, uiLocale) {
  const [languages, setLanguages] = useState([]);

  useEffect(() => {
    let active = true;
    designsApi.languages()
      .then((list) => {
        if (active) setLanguages(list);
      })
      .catch((error) => console.error('[NewDesignPage] Could not load the languages.', error));
    return () => {
      active = false;
    };
  }, [designsApi]);

  return { languages, defaultCode: defaultLanguageCode(languages, uiLocale) };
}

/**
 * Creating a design (#1553, epic #1505) at /teacher/designs/new: the React
 * port of the AngularJS page `#!/designs/new` (CreateDesignController,
 * design.new.html). A short form: the title and the language are required,
 * the case is optional (decision of 2026-12-29), and tags. `?caseId=`
 * preselects a case (#1019). Creating opens the new design in the editor.
 *
 * - `services`: the API modules (library/libraryServices.js), for tests.
 */
export default function NewDesignPage({ services = DESIGNS_AREA_SERVICES }) {
  const { t, locale } = useTranslation();
  const navigate = useNavigate();
  const titleId = useId();
  const titleErrorId = useId();
  const languageId = useId();
  const { designsApi, casesApi, tagsApi } = services;
  const preselection = useCasePreselection(casesApi);
  const { languages, defaultCode } = useLanguages(designsApi, locale);

  const [title, setTitle] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [tags, setTags] = useState([]);
  const [chosenLanguage, setChosenLanguage] = useState(null);
  // The teacher's own choice of case, once they pick or remove one; until
  // then, the URL's preselection.
  const [caseChoice, setCaseChoice] = useState(null);
  const [caseErrorKey, setCaseErrorKey] = useState(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const selectedCase = caseChoice ? caseChoice.caseItem : preselection.caseItem;
  const shownCaseErrorKey = caseChoice ? caseErrorKey : (caseErrorKey ?? preselection.errorKey);
  const languageCode = chosenLanguage ?? defaultCode;
  const titleMissing = title.trim() === '';
  const showTitleError = titleMissing && (submitted || titleTouched);

  const chooseCase = (caseItem) => {
    setCaseChoice({ caseItem: caseItem ?? null });
    setCaseErrorKey(null);
  };

  const goBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate(designsLibraryTarget().to);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    setSubmitted(true);
    if (titleMissing || !languageCode || preselection.loading || saving) {
      return;
    }
    setSaving(true);
    setFailed(false);
    setCaseErrorKey(null);
    try {
      const { id } = await designsApi.create(newDesignFields({ title, caseItem: selectedCase, tags, languageCode }));
      followTarget(designEditorTarget(id), navigate);
    } catch (error) {
      console.error('[NewDesignPage] Could not create the design.', error);
      // The case can no longer be pointed at (#924): say so and clear it, so
      // the teacher can pick another one or create the design without one.
      if (isDesignRefusal(error, DESIGN_REFUSAL_CODES.CASE_NOT_AVAILABLE)) {
        setCaseChoice({ caseItem: null });
        setCaseErrorKey('save_design_case_not_available');
      } else {
        setFailed(true);
      }
      setSaving(false);
    }
  };

  return (
    <div className="container-fluid new-design-page">
      <h2 className="h3 new-design-title">
        <i className="fa fa-paint-brush" aria-hidden="true" /> {t('design_create_activity_design')}
      </h2>
      <button type="button" className="btn btn-outline-secondary btn-sm mb-3" onClick={goBack}>
        <i className="fa fa-arrow-left" aria-hidden="true" /> {t('go_back')}
      </button>

      <section className="new-design-indications mb-3">
        <h3 className="h5">{t('design_new_indications_heading')}</h3>
        <ul>
          <li>
            {t('design_new_indication_case_before_link')}{' '}
            <DesignLink target={newCaseTarget()}>{t('design_new_indication_case_link')}</DesignLink>{' '}
            {t('design_new_indication_case_after_link')}
          </li>
          <li>{t('design_new_indication_title_tags')}</li>
        </ul>
      </section>

      <form noValidate onSubmit={submit}>
        <fieldset className="mb-3">
          <legend className="h5">{t('design_new_case_section')}</legend>
          <CaseSearchSelector
            selectedCase={selectedCase}
            onSelect={chooseCase}
            onClear={() => chooseCase(null)}
            search={casesApi.search}
          />
          {preselection.loading && <p className="form-text">{t('design_new_from_case_loading')}</p>}
          {shownCaseErrorKey && <p className="text-danger small" role="alert">{t(shownCaseErrorKey)}</p>}
        </fieldset>

        <fieldset className="mb-3">
          <legend className="h5">{t('design_title_and_tags')}</legend>
          <div className="mb-3">
            <label className="form-label" htmlFor={titleId}>
              {t('design_title_input_label')}<span className="text-danger" aria-hidden="true"> *</span>
            </label>
            <input
              id={titleId}
              type="text"
              className={`form-control${showTitleError ? ' is-invalid' : ''}`}
              value={title}
              required
              aria-invalid={showTitleError ? 'true' : undefined}
              aria-describedby={showTitleError ? titleErrorId : undefined}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={() => setTitleTouched(true)}
            />
            <div className="form-text">{t('required_field_note')}</div>
            {showTitleError && (
              <div className="invalid-feedback d-block" id={titleErrorId}>{t('design_title_required_error')}</div>
            )}
          </div>
          <div className="mb-3">
            <TagSelector tags={tags} onChange={setTags} search={(query) => tagsApi.search(query, { scope: 'design', locale })} />
          </div>
          <div className="mb-3">
            <label className="form-label" htmlFor={languageId}>
              {t('language')}<span className="text-danger" aria-hidden="true"> *</span>
            </label>
            <select
              id={languageId}
              className="form-select"
              value={languageCode}
              required
              onChange={(event) => setChosenLanguage(event.target.value)}
            >
              {languages.length === 0 && <option value={languageCode}>{languageCode}</option>}
              {languages.map((language) => (
                <option key={language.code} value={language.code}>{language.native_name}</option>
              ))}
            </select>
          </div>
        </fieldset>

        {failed && <div className="alert alert-danger" role="alert">{t('designs_create_failed')}</div>}

        <hr />
        <button className="btn btn-primary" type="submit" disabled={preselection.loading || saving} aria-busy={saving ? 'true' : undefined}>
          {t('next')}
        </button>
      </form>
    </div>
  );
}
