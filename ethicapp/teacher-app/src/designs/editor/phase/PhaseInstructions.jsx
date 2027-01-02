import { useId } from 'react';
import RichText from '@ethicapp/shared/rich-text/RichText.jsx';
import { phaseHasInstructions, withPhaseHasInstructions } from '@ethicapp/common/phase-instructions.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { describedByOf } from '../problems/describedBy.js';
import FieldProblems from '../problems/FieldProblems.jsx';
import { useFieldProblems, useProblemTarget } from '../problems/problemsContext.js';
import { phaseTarget } from '../problems/problemTargets.js';
import DesignRichTextEditor from '../richText/DesignRichTextEditor.jsx';
import './phase-settings.scss';

/**
 * The phase's instructions in the phase area (slot `PhaseInstructions`,
 * #1557): the design's rich text field, with the case's videos, storing
 * `instructions` and `instructionsContentType` (text/markdown, #767).
 *
 * The heading's row holds the checkbox "This phase has instructions"
 * (#1491), stored as `hasInstructions` through the store, so undo and
 * autosave treat it as any other field (common/modules/phase-instructions.js:
 * unchecked is `false`, checked is no field). New phases have no field, so
 * they start checked. Checked, the field is shown and a design is complete
 * only when the text is written (epic #1321), so an empty text is marked; it
 * does not hold saving. Unchecked, the field is hidden and the text is kept,
 * so checking the box again brings it back; the phase then has no
 * instructions for completeness, participants and the preview.
 *
 * A read-only editor shows the text, or that the phase has no instructions.
 * The server's error about empty instructions shows under the field, which
 * is where "Ir" goes for it (problems/, #1559).
 *
 * Props: `{ store, state, phase, phaseIndex }`.
 */
export default function PhaseInstructions({ store, state, phase }) {
  const { t } = useTranslation();
  const headingId = useId();
  const helpId = useId();
  const checkboxId = useId();
  const offHelpId = useId();
  const hasInstructions = phaseHasInstructions(phase);
  const text = typeof phase.instructions === 'string' ? phase.instructions : '';
  const empty = text.trim() === '';
  const target = phaseTarget(phase.key, 'instructions');
  const editorRef = useProblemTarget(target);
  const problems = useFieldProblems(state, target);
  const problemsId = `${helpId}-problems`;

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

  const setHasInstructions = (checked) => {
    // editPhase edits a copy in place: it takes the field as the common
    // writer leaves it.
    store.editPhase(phase.key, (copy) => {
      const next = withPhaseHasInstructions(copy, checked);
      delete copy.hasInstructions;
      Object.assign(copy, next);
    }, { path: ['hasInstructions'] });
  };

  const readOnlyBody = () => {
    if (!hasInstructions) {
      return <p className="text-body-secondary mb-0">{t('design_editor_phase_without_instructions')}</p>;
    }
    return empty
      ? <p className="text-body-secondary mb-0">{t('design_editor_no_instructions')}</p>
      : <RichText text={text} contentType={phase.instructionsContentType} />;
  };

  return (
    <section className="card design-editor-instructions" aria-labelledby={headingId}>
      <div className="card-body">
        <div className="design-editor-instructions-head">
          <h3 className="h6" id={headingId}>{t('phase_instructions_title')}</h3>
          {!state.readOnly && (
            <div className="form-check mb-0 design-editor-has-instructions">
              <input
                id={checkboxId}
                type="checkbox"
                className="form-check-input"
                checked={hasInstructions}
                aria-describedby={hasInstructions ? helpId : offHelpId}
                onChange={(event) => setHasInstructions(event.target.checked)}
              />
              <label className="form-check-label" htmlFor={checkboxId}>{t('phase_has_instructions_label')}</label>
            </div>
          )}
        </div>
        {state.readOnly && readOnlyBody()}
        {!state.readOnly && !hasInstructions && (
          <p className="form-text mt-0 mb-0" id={offHelpId}>{t('phase_instructions_off_help')}</p>
        )}
        {!state.readOnly && hasInstructions && (
          <>
            <p className="form-text mt-0" id={helpId}>{t('phase_instructions_help')}</p>
            <DesignRichTextEditor
              ref={editorRef}
              store={store}
              state={state}
              text={text}
              contentType={phase.instructionsContentType}
              onChange={setInstructions}
              labelledBy={headingId}
              describedBy={describedByOf(helpId, problems.length > 0 && problemsId)}
              placeholder={t('phase_instructions_placeholder')}
              invalid={empty || problems.length > 0}
            />
            <FieldProblems id={problemsId} problems={problems} />
          </>
        )}
      </div>
    </section>
  );
}
