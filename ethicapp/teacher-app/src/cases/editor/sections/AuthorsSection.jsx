import { useTranslation } from '../../../i18n/useTranslation.js';
import {
  authorFieldId,
  problemMessagesAt,
  withAddedAuthor,
  withAuthorField,
  withFirstAuthorFromProfile,
  withoutAuthor
} from '../caseForm.js';
import EditorSection, { RequiredMark } from './EditorSection.jsx';
import FieldMessages from './FieldMessages.jsx';
import { invalidProps } from './fieldProps.js';

const FIELDS = Object.freeze([
  Object.freeze({ field: 'firstname', name: 'authorFirstname', labelKey: 'author_firstname', type: 'text' }),
  Object.freeze({ field: 'lastname', name: 'authorLastname', labelKey: 'author_lastname', type: 'text' }),
  Object.freeze({ field: 'email', name: 'authorEmail', labelKey: 'case_editor_author_email', type: 'email' })
]);

function LockedAuthors({ authors }) {
  const { t } = useTranslation();
  return (
    <ul className="list-unstyled case-editor-locked-authors mb-0">
      {authors.map((author, index) => (
        // Authors have no id of their own: rows are keyed by position.
        <li key={index}>
          {`${author.authorFirstname} ${author.authorLastname}`.trim()}
          {author.authorEmail && <span className="text-body-secondary">{` · ${author.authorEmail}`}</span>}
          {index === 0 && <span className="badge rounded-pill text-bg-light border ms-2">{t('primary_author')}</span>}
        </li>
      ))}
    </ul>
  );
}

/**
 * "Autores" (#1607; frame C), a port of `case-author-editor`: one row per
 * author with their first name, last name and email, all required; the
 * first is "Autor principal", with "Yo soy el primer autor", which fills it
 * from the profile and keeps it so. An email is checked as an address and
 * against the other authors'. A case in use lists them as text (frame D).
 *
 * Props: `{ value, onChange(updater), problems, locked, profile }`.
 */
export default function AuthorsSection({ value, onChange, problems, locked = false, profile = null }) {
  const { t } = useTranslation();
  const { authors } = value;
  const fromProfile = value.isFirstAuthorCurrentUser === true;

  return (
    <EditorSection sectionId="authors" titleKey="ethical_case_authors" required locked={locked}>
      {locked ? <LockedAuthors authors={authors} /> : (
        <>
          <ol className="list-unstyled case-editor-authors">
            {authors.map((author, index) => {
              const primary = index === 0;
              const readOnly = primary && fromProfile;
              return (
                <li key={index} className="case-editor-author" role="group" aria-label={t('case_editor_author_number', { number: index + 1 })}>
                  {primary && (
                    <div className="d-flex flex-wrap align-items-center gap-3 mb-2">
                      <span className="badge rounded-pill text-bg-light border">{t('primary_author')}</span>
                      {profile && (
                        <div className="form-check form-switch mb-0">
                          <input
                            id="case-editor-author-me"
                            type="checkbox"
                            role="switch"
                            className="form-check-input"
                            checked={fromProfile}
                            onChange={(event) => {
                              const on = event.target.checked;
                              onChange((form) => withFirstAuthorFromProfile(form, profile, on));
                            }}
                          />
                          <label className="form-check-label" htmlFor="case-editor-author-me">
                            {t('ethical_cases_i_am_primary_author')}
                          </label>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="case-editor-author-fields">
                    {FIELDS.map(({ field, name, labelKey, type }) => {
                      const id = authorFieldId(index, field);
                      const messages = problemMessagesAt(problems, id);
                      return (
                        <div key={field} className={`case-editor-field case-editor-author-${field}`}>
                          <label className="form-label" htmlFor={id}>{t(labelKey)}<RequiredMark /></label>
                          <input
                            id={id}
                            type={type}
                            className={`form-control${messages.length > 0 ? ' is-invalid' : ''}`}
                            value={author[name]}
                            readOnly={readOnly}
                            required
                            onChange={(event) => {
                              const fieldValue = event.target.value;
                              onChange((form) => withAuthorField(form, index, name, fieldValue));
                            }}
                            {...invalidProps(id, messages)}
                          />
                          <FieldMessages fieldId={id} messageKeys={messages} />
                        </div>
                      );
                    })}
                    {authors.length > 1 && !readOnly && (
                      <button
                        type="button"
                        className="btn btn-outline-danger btn-sm case-editor-author-remove"
                        title={t('remove_author')}
                        aria-label={t('remove_author')}
                        onClick={() => onChange((form) => withoutAuthor(form, index))}
                      >
                        <i className="fa-solid fa-trash" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => onChange(withAddedAuthor)}>
            <i className="fa-solid fa-plus me-1" aria-hidden="true" />
            {t('add_author')}
          </button>
        </>
      )}
    </EditorSection>
  );
}
