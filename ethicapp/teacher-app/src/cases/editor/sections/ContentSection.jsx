import { useTranslation } from '../../../i18n/useTranslation.js';
import TagSelector from '../../../designs/create/TagSelector.jsx';
import { CASE_FORM_FIELD_IDS, problemMessagesAt } from '../caseForm.js';
import EditorSection, { RequiredMark } from './EditorSection.jsx';
import FieldMessages from './FieldMessages.jsx';
import { invalidProps } from './fieldProps.js';
import '../../../designs/create/new-design-page.scss';

const { title: TITLE_ID, language: LANGUAGE_ID } = CASE_FORM_FIELD_IDS;

function languageName(languages, code) {
  return languages.find((language) => language.code === code)?.native_name || code || '';
}

function LockedContent({ value, languages }) {
  const { t } = useTranslation();
  return (
    <dl className="case-editor-facts">
      <div className="case-editor-fact case-editor-fact-wide">
        <dt>{t('title')}</dt>
        <dd>{value.title}</dd>
      </div>
      <div className="case-editor-fact">
        <dt>{t('language')}</dt>
        <dd>{languageName(languages, value.languageCode)}</dd>
      </div>
      <div className="case-editor-fact case-editor-fact-full">
        <dt>{t('semantic_tags')}</dt>
        <dd>
          {value.tags.length === 0 ? <span className="text-body-secondary">{t('case_editor_no_tags')}</span> : (
            <ul className="list-unstyled d-flex flex-wrap gap-2 mb-0">
              {value.tags.map((tag) => (
                <li key={tag.id} className="badge rounded-pill text-bg-light border design-tag-chip">{tag.label}</li>
              ))}
            </ul>
          )}
        </dd>
      </div>
    </dl>
  );
}

/**
 * "Título, idioma y etiquetas" (#1607; frames A and C): the case's title,
 * its language, which moved here from "Idioma y visibilidad" since it
 * describes the content, and its tags (TagSelector, up to five). A case in
 * use shows them as text (frame D).
 *
 * Props: `{ value, onChange(patch), problems, locked, languages,
 * searchTags(query) }`.
 */
export default function ContentSection({ value, onChange, problems, locked = false, languages, searchTags }) {
  const { t } = useTranslation();
  const titleMessages = problemMessagesAt(problems, TITLE_ID);
  const languageMessages = problemMessagesAt(problems, LANGUAGE_ID);
  const knownLanguage = languages.some((language) => language.code === value.languageCode);

  return (
    <EditorSection sectionId="content" titleKey="case_editor_section_content" required locked={locked}>
      {locked ? <LockedContent value={value} languages={languages} /> : (
        <>
          <div className="row g-3 mb-3">
            <div className="col-md-8 case-editor-field">
              <label className="form-label" htmlFor={TITLE_ID}>{t('title')}<RequiredMark /></label>
              <input
                id={TITLE_ID}
                type="text"
                className={`form-control${titleMessages.length > 0 ? ' is-invalid' : ''}`}
                value={value.title}
                required
                onChange={(event) => onChange({ title: event.target.value })}
                {...invalidProps(TITLE_ID, titleMessages)}
              />
              <FieldMessages fieldId={TITLE_ID} messageKeys={titleMessages} />
            </div>
            <div className="col-md-4 case-editor-field">
              <label className="form-label" htmlFor={LANGUAGE_ID}>{t('language')}<RequiredMark /></label>
              <select
                id={LANGUAGE_ID}
                className={`form-select${languageMessages.length > 0 ? ' is-invalid' : ''}`}
                value={value.languageCode}
                required
                onChange={(event) => onChange({ languageCode: event.target.value })}
                {...invalidProps(LANGUAGE_ID, languageMessages)}
              >
                {!knownLanguage && <option value={value.languageCode}>{value.languageCode}</option>}
                {languages.map((language) => (
                  <option key={language.code} value={language.code}>{language.native_name}</option>
                ))}
              </select>
              <FieldMessages fieldId={LANGUAGE_ID} messageKeys={languageMessages} />
            </div>
          </div>
          <TagSelector tags={value.tags} onChange={(tags) => onChange({ tags })} search={searchTags} />
        </>
      )}
    </EditorSection>
  );
}
