import { useId, useRef, useState } from 'react';
import {
  DIALOG_STEPS,
  correctionErrorView,
  correctionResult,
  designCarryView
} from './correctionOutcomes.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import {
  ApplyToDesignField,
  CloseButton,
  CorrectionDesignResult,
  CorrectionError,
  SaveButton
} from './CorrectionParts.jsx';
import { correctionsApi } from './correctionsApi.js';
import ModalDialog from './ModalDialog.jsx';

/**
 * The "Edit instructions" dialog of a phase (#1534, epic #1502): the
 * instructions of the phase in progress or of a later one, sent with
 * PATCH /activities/:sid/phases/:phase_id/instructions, and "Also apply to
 * the original design". Participants keep their answers; the server stores
 * no note for it.
 *
 * The instructions keep their content type, which is not sent: Markdown
 * instructions are edited as their Markdown source.
 *
 * "This phase has instructions" turns them on or off (#1491), sent as
 * `hasInstructions`. Unchecked, the text field is hidden and its text is
 * kept in the snapshot, so participants see the instructions disappear;
 * checked, they need a text that is not blank, which the field starts from
 * the text the snapshot keeps.
 *
 * - `phase`: a phase of activityDesignView(), as it was when the dialog opened.
 * - `designPhases`: the snapshot's phases when the dialog opened.
 * - `onClose(result)`: correctionResult() of what was saved, or null.
 */
export default function PhaseInstructionsDialog({
  store, phase, designId = null, designPhases = [], onClose, api = correctionsApi
}) {
  const { t } = useTranslation();
  const id = useId();
  const checkboxId = useId();
  const offHelpId = useId();
  const [before] = useState(() => ({
    instructions: typeof phase.instructions === 'string' ? phase.instructions : '',
    hasInstructions: phase.hasInstructions !== false
  }));
  const [form, setForm] = useState(() => ({ ...before, applyToDesign: false }));
  const [step, setStep] = useState(DIALOG_STEPS.EDIT);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);
  const submittingRef = useRef(false);
  const savedRef = useRef(null);

  const blank = form.hasInstructions && form.instructions.trim() === '';
  const changed = form.instructions !== before.instructions || form.hasInstructions !== before.hasInstructions;
  const canSave = !submitting && changed && !blank;

  const close = () => {
    if (!submittingRef.current) {
      onClose(savedRef.current);
    }
  };

  const save = async () => {
    if (!canSave || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const outcome = await api.correctPhaseInstructions(store.sessionId, phase.key, {
        instructions: form.instructions,
        hasInstructions: form.hasInstructions,
        applyToDesign: form.applyToDesign
      });
      if (!outcome.ok) {
        setError(correctionErrorView(outcome));
        return;
      }
      const result = correctionResult(outcome.data, phase);
      savedRef.current = result;
      const designView = designCarryView(outcome.data?.design, { designId, phases: designPhases });
      if (designView) {
        setSaved({ result, designView });
        setStep(DIALOG_STEPS.RESULT);
        return;
      }
      onClose(result);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const footer = step === DIALOG_STEPS.RESULT
    ? <CloseButton onClick={close} />
    : (
      <>
        <button type="button" className="btn btn-outline-secondary" disabled={submitting} onClick={close}>
          {t('cancel')}
        </button>
        <SaveButton submitting={submitting} disabled={!canSave} onClick={save} />
      </>
    );

  return (
    <ModalDialog
      className="phase-instructions-dialog"
      title={t('corrections_instructions_dialog_title', { number: phase.number })}
      busy={submitting}
      onCancel={close}
      footer={footer}
    >
      {step === DIALOG_STEPS.EDIT && (
        <>
          <p className="form-text mt-0">{t('corrections_instructions_help')}</p>
          <div className="form-check mb-3">
            <input
              id={checkboxId}
              type="checkbox"
              className="form-check-input"
              checked={form.hasInstructions}
              disabled={submitting}
              aria-describedby={form.hasInstructions ? undefined : offHelpId}
              onChange={(event) => {
                const { checked } = event.target;
                setForm((current) => ({ ...current, hasInstructions: checked }));
              }}
            />
            <label className="form-check-label" htmlFor={checkboxId}>{t('phase_has_instructions_label')}</label>
          </div>
          {form.hasInstructions ? (
            <div className="mb-3">
              <label className="form-label" htmlFor={id}>{t('phase_instructions_title')}</label>
              <textarea
                id={id}
                className={`form-control${blank ? ' border-warning' : ''}`}
                rows={5}
                value={form.instructions}
                disabled={submitting}
                onChange={(event) => setForm((current) => ({ ...current, instructions: event.target.value }))}
              />
            </div>
          ) : (
            <p className="form-text mb-3" id={offHelpId}>{t('corrections_instructions_off_help')}</p>
          )}
          <ApplyToDesignField
            checked={form.applyToDesign}
            disabled={submitting}
            onChange={(applyToDesign) => setForm((current) => ({ ...current, applyToDesign }))}
          />
          <CorrectionError error={error} />
        </>
      )}
      {step === DIALOG_STEPS.RESULT && <CorrectionDesignResult result={saved.result} designView={saved.designView} />}
    </ModalDialog>
  );
}
