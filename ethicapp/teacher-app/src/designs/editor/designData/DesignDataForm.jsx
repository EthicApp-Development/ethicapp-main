import { useId } from 'react';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { tagsApi as defaultTagsApi } from '../../api/tagsApi.js';
import TagSelector from '../../create/TagSelector.jsx';
import { describedByOf } from '../problems/describedBy.js';
import FieldProblems from '../problems/FieldProblems.jsx';
import { useFieldProblems, useProblemTarget } from '../problems/problemsContext.js';
import { designTarget } from '../problems/problemTargets.js';
import CaseField from './CaseField.jsx';
// The create page's case and tag pickers (#1553) carry their styles there.
import '../../create/new-design-page.scss';

/**
 * "Datos del diseño" in the phase area (#1555, frame H of
 * docs/design/design-editor/): the title, description and tags, then the
 * case and the language. Once an activity uses the design, its case and
 * language are locked (epic #1364): activities read them from the design.
 * The title shows its completeness error and is where "Ir" goes for it
 * (problems/, #1559).
 *
 * `apis`: `{ tags, cases }` for the searches, the page's by default.
 */
export default function DesignDataForm({ store, state, apis = {} }) {
  const { t, locale } = useTranslation();
  const tags = apis.tags ?? defaultTagsApi;
  const titleId = useId();
  const headingId = useId();
  const descriptionId = useId();
  const languageId = useId();
  const noteId = useId();
  const { document, columns, columnsLocked, readOnly, languages } = state;
  const languageKnown = languages.some((language) => language.code === columns.languageCode);
  // The title's completeness error (#1559): "Ir" focuses the field.
  const titleTarget = designTarget('title');
  const titleRef = useProblemTarget(titleTarget);
  const titleProblems = useFieldProblems(state, titleTarget);
  const titleProblemsId = `${titleId}-problems`;

  return (
    <section className="design-editor-design-data" aria-labelledby={headingId}>
      <div className="design-editor-phase-head">
        <h2 className="h4 mb-0" id={headingId}>{t('design_editor_design_data')}</h2>
      </div>

      <div className="card mb-3">
        <div className="card-body">
          <div className="mb-3">
            <label className="form-label" htmlFor={titleId}>{t('design_title_input_label')}</label>
            <input
              ref={titleRef}
              id={titleId}
              type="text"
              className={`form-control${titleProblems.length > 0 ? ' is-invalid' : ''}`}
              value={document.title}
              disabled={readOnly}
              aria-invalid={titleProblems.length > 0 ? 'true' : undefined}
              aria-describedby={describedByOf(titleProblems.length > 0 && titleProblemsId)}
              onChange={(event) => store.setField(['title'], event.target.value, { typing: true })}
            />
            <FieldProblems id={titleProblemsId} problems={titleProblems} />
          </div>
          <div className="mb-3">
            <label className="form-label" htmlFor={descriptionId}>{t('description')}</label>
            <textarea
              id={descriptionId}
              className="form-control"
              rows={3}
              value={typeof document.description === 'string' ? document.description : ''}
              disabled={readOnly}
              onChange={(event) => store.setField(
                ['description'],
                event.target.value === '' ? undefined : event.target.value,
                { typing: true }
              )}
            />
          </div>
          <TagSelector
            tags={columns.tags}
            disabled={readOnly}
            search={(query) => tags.search(query, { scope: 'design', locale })}
            onChange={(chosen) => store.setColumn('tagIds', chosen)}
          />
        </div>
      </div>

      <div className="card">
        <div className="card-body">
          <div className="mb-3">
            <CaseField
              value={columns.case}
              locked={columnsLocked}
              disabled={readOnly}
              api={apis.cases}
              onChange={(caseObject) => store.setColumn('caseId', caseObject)}
            />
          </div>
          <div className={columnsLocked ? 'mb-2' : ''}>
            <label className="form-label" htmlFor={languageId}>{t('language')}</label>
            <div className="input-group">
              <select
                id={languageId}
                className="form-select"
                value={columns.languageCode ?? ''}
                disabled={readOnly || columnsLocked}
                aria-describedby={columnsLocked ? noteId : undefined}
                onChange={(event) => store.setColumn('languageCode', event.target.value)}
              >
                {!languageKnown && <option value={columns.languageCode ?? ''}>{columns.languageCode ?? ''}</option>}
                {languages.map((language) => (
                  <option key={language.code} value={language.code}>
                    {language.native_name ?? language.name ?? language.code}
                  </option>
                ))}
              </select>
              {columnsLocked && (
                <span className="input-group-text" title={t('design_editor_locked_label')}>
                  <i className="fa-solid fa-lock" aria-hidden="true" />
                  <span className="visually-hidden">{t('design_editor_locked_label')}</span>
                </span>
              )}
            </div>
          </div>
          {columnsLocked && (
            <p className="form-text mb-0 design-editor-locked-note" role="note" id={noteId}>
              <i className="fa-solid fa-lock me-1" aria-hidden="true" />
              {t('design_case_language_locked_note')}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
