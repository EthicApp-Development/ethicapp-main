import { useTranslation } from '../../../i18n/useTranslation.js';
import CaseRightsFields from '../../../designs/share/CaseRightsFields.jsx';
import { VISIBILITY_OPTIONS, withRightsStatus } from '../../../designs/share/caseSharingForm.js';
import { CASE_FORM_FIELD_IDS, problemMessagesAt } from '../caseForm.js';
import EditorSection, { RequiredMark } from './EditorSection.jsx';
import FieldMessages from './FieldMessages.jsx';
import { invalidProps, messagesId } from './fieldProps.js';

const VISIBILITY_ID = CASE_FORM_FIELD_IDS.visibility;
const HELP_ID = `${VISIBILITY_ID}-help`;

function PrivateWarning({ designs }) {
  const { t } = useTranslation();
  return (
    <div className="alert alert-warning case-editor-private-warning" role="status">
      <p className="fw-semibold mb-1">
        {designs.length === 1
          ? t('case_editor_private_warning_one')
          : t('case_editor_private_warning_other', { count: designs.length })}
      </p>
      <ul className="mb-0">
        {designs.map((design) => <li key={design.id}>{design.title}</li>)}
      </ul>
    </div>
  );
}

/**
 * "Visibilidad, derechos y licencia" (#1607; frames C, D and H): the
 * visibility with today's help text, then CaseRightsFields from the designs
 * area. They stay editable on a case in use, which saves only them (PATCH
 * /cases/:id/sharing). Choosing "Privado" for a public case lists, before
 * saving, its public designs that will become private (frame H).
 *
 * Props: `{ value, onChange(patch|updater), problems, showProblems,
 * licenses, initialVisibility, publicDesigns }`: `initialVisibility` is the
 * case's saved visibility and `publicDesigns` GET /cases/:id's, on edit.
 */
export default function SharingSection({
  value,
  onChange,
  problems,
  showProblems = false,
  licenses,
  initialVisibility = null,
  publicDesigns = []
}) {
  const { t } = useTranslation();
  const visibilityMessages = problemMessagesAt(problems, VISIBILITY_ID);
  const madePrivate = initialVisibility === 'public' && value.visibility === 'private';

  return (
    <EditorSection sectionId="sharing" titleKey="case_editor_section_sharing" required>
      <div className="case-editor-field mb-3">
        <label className="form-label" htmlFor={VISIBILITY_ID}>{t('visibility')}<RequiredMark /></label>
        <select
          id={VISIBILITY_ID}
          className={`form-select case-editor-visibility${visibilityMessages.length > 0 ? ' is-invalid' : ''}`}
          value={value.visibility}
          required
          onChange={(event) => onChange({ visibility: event.target.value })}
          {...invalidProps(VISIBILITY_ID, visibilityMessages)}
          aria-describedby={visibilityMessages.length > 0 ? `${messagesId(VISIBILITY_ID)} ${HELP_ID}` : HELP_ID}
        >
          {VISIBILITY_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
          ))}
        </select>
        <FieldMessages fieldId={VISIBILITY_ID} messageKeys={visibilityMessages} />
        <p id={HELP_ID} className="form-text">{t('case_visibility_public_help')}</p>
        {madePrivate && publicDesigns.length > 0 && <PrivateWarning designs={publicDesigns} />}
      </div>
      <CaseRightsFields
        form={value}
        licenses={licenses}
        showErrors={showProblems}
        idPrefix={CASE_FORM_FIELD_IDS.sharingPrefix}
        onChange={(name, fieldValue) => onChange({ [name]: fieldValue })}
        onRightsStatusChange={(rightsStatus) => onChange((form) => withRightsStatus(form, rightsStatus))}
      />
    </EditorSection>
  );
}
