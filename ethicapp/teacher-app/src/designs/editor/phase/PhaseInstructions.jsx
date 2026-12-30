import RichText from '@ethicapp/shared/rich-text/RichText.jsx';
import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * The phase's instructions in the phase area (slot `PhaseInstructions`,
 * #1555). Shown read-only for now; sub-issue 09 (#1557) owns this folder and
 * makes them editable with the shared RichTextEditor and the case's videos.
 *
 * Props: `{ store, state, phase, phaseIndex }`.
 */
export default function PhaseInstructions({ phase }) {
  const { t } = useTranslation();
  const text = typeof phase.instructions === 'string' ? phase.instructions : '';

  return (
    <section className="card design-editor-instructions">
      <div className="card-body">
        <h3 className="h6">{t('phase_instructions_title')}</h3>
        {text.trim() === ''
          ? <p className="text-body-secondary mb-0">{t('design_editor_no_instructions')}</p>
          : <RichText text={text} contentType={phase.instructionsContentType} />}
      </div>
    </section>
  );
}
