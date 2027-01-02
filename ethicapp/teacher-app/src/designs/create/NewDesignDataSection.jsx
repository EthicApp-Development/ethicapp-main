import EditorSection, { RequiredMark } from '../../cases/editor/sections/EditorSection.jsx';
import FieldMessages from '../../cases/editor/sections/FieldMessages.jsx';
import { invalidProps } from '../../cases/editor/sections/fieldProps.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { NEW_DESIGN_FIELD_IDS, NEW_DESIGN_LANGUAGE_SOURCES } from './newDesignForm.js';
import TagSelector from './TagSelector.jsx';

const { title: TITLE_ID, language: LANGUAGE_ID } = NEW_DESIGN_FIELD_IDS;

/**
 * "Título, idioma y etiquetas" (#1644, frames A, D and H of
 * docs/design/design-create/), as the case editor's ContentSection: the
 * title and the language side by side, then the tags, each with its help
 * text. The language's help text says when it came from the chosen case
 * (decision 3). While the language is pending (#1654), the field is
 * disabled and says it is loading.
 *
 * Props: `{ title, onTitleChange, titleMessages, language, onLanguageChange,
 * languages, tags, onTagsChange, searchTags }`: `language`, newDesignLanguage's
 * `{ code, source }`; `titleMessages`, the title's message keys.
 */
export default function NewDesignDataSection({
  title,
  onTitleChange,
  titleMessages = [],
  language,
  onLanguageChange,
  languages,
  tags,
  onTagsChange,
  searchTags
}) {
  const { t } = useTranslation();
  const pending = language.source === NEW_DESIGN_LANGUAGE_SOURCES.PENDING;
  const knownLanguage = languages.some((entry) => entry.code === language.code);
  const languageHelpId = `${LANGUAGE_ID}-help`;

  return (
    <EditorSection sectionId="design-data" titleKey="case_editor_section_content">
      <div className="row g-3 mb-3">
        <div className="col-md-7 col-xl-8 case-editor-field">
          <label className="form-label" htmlFor={TITLE_ID}>{t('design_title_input_label')}<RequiredMark /></label>
          <input
            id={TITLE_ID}
            type="text"
            className={`form-control${titleMessages.length > 0 ? ' is-invalid' : ''}`}
            value={title}
            required
            onChange={(event) => onTitleChange(event.target.value)}
            {...invalidProps(TITLE_ID, titleMessages)}
          />
          <FieldMessages fieldId={TITLE_ID} messageKeys={titleMessages} />
        </div>
        <div className="col-md-5 col-xl-4 case-editor-field">
          <label className="form-label" htmlFor={LANGUAGE_ID}>{t('language')}<RequiredMark /></label>
          <select
            id={LANGUAGE_ID}
            className="form-select"
            value={language.code}
            required
            disabled={pending}
            aria-busy={pending || undefined}
            aria-describedby={languageHelpId}
            onChange={(event) => onLanguageChange(event.target.value)}
          >
            {pending && <option value="">{t('loading')}</option>}
            {!pending && !knownLanguage && <option value={language.code}>{language.code}</option>}
            {languages.map((entry) => (
              <option key={entry.code} value={entry.code}>{entry.native_name}</option>
            ))}
          </select>
          <p className="form-text mb-0" id={languageHelpId}>
            {language.source === NEW_DESIGN_LANGUAGE_SOURCES.CASE
              ? t('design_create_language_from_case')
              : t('design_create_language_help')}
          </p>
        </div>
      </div>
      <TagSelector tags={tags} onChange={onTagsChange} search={searchTags} hintKey="design_create_tags_hint" />
    </EditorSection>
  );
}
