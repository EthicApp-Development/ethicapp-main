import { useId } from 'react';
import RichText from '@ethicapp/shared/rich-text/RichText.jsx';
import { useTranslation } from '../../../i18n/useTranslation.js';
import DesignRichTextEditor from '../richText/DesignRichTextEditor.jsx';
import './phase-settings.scss';

/**
 * The phase's instructions in the phase area (slot `PhaseInstructions`,
 * #1557), the port of the AngularJS `phase-instructions-edit`: the design's
 * rich text field, with the case's videos, storing `instructions` and
 * `instructionsContentType` (text/markdown, #767) as today. A v2 phase always
 * has instructions and a design is complete only when they are written
 * (epic #1321), so an empty text is marked; it does not hold saving. The
 * heading's row leaves room for the choice of #1491. A read-only editor
 * shows the text.
 *
 * Props: `{ store, state, phase, phaseIndex }`.
 */
export default function PhaseInstructions({ store, state, phase }) {
  const { t } = useTranslation();
  const headingId = useId();
  const helpId = useId();
  const text = typeof phase.instructions === 'string' ? phase.instructions : '';
  const empty = text.trim() === '';

  const setInstructions = ({ text: nextText, contentType }) => {
    if (contentType === phase.instructionsContentType) {
      store.setField(['phases', phase.key, 'instructions'], nextText, { typing: true });
      return;
    }
    store.editPhase(phase.key, (copy) => {
      copy.instructions = nextText;
      copy.instructionsContentType = contentType;
    }, { path: ['instructions'] });
  };

  return (
    <section className="card design-editor-instructions" aria-labelledby={headingId}>
      <div className="card-body">
        <div className="design-editor-instructions-head">
          <h3 className="h6" id={headingId}>{t('phase_instructions_title')}</h3>
        </div>
        {state.readOnly ? (
          empty
            ? <p className="text-body-secondary mb-0">{t('design_editor_no_instructions')}</p>
            : <RichText text={text} contentType={phase.instructionsContentType} />
        ) : (
          <>
            <p className="form-text mt-0" id={helpId}>{t('phase_instructions_help')}</p>
            <DesignRichTextEditor
              store={store}
              state={state}
              text={text}
              contentType={phase.instructionsContentType}
              onChange={setInstructions}
              labelledBy={headingId}
              describedBy={helpId}
              placeholder={t('phase_instructions_placeholder')}
              invalid={empty}
            />
          </>
        )}
      </div>
    </section>
  );
}
