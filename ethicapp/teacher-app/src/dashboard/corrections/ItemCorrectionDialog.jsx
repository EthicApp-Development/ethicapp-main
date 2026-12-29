import { useCallback, useMemo, useState } from 'react';
import { DIALOG_STEPS } from '@ethicapp/teacher-helpers/correction-outcomes.js';
import {
  CORRECTION_ACTIONS,
  PHASE_STATUS,
  classifyDefinitionChange,
  correctionPlan,
  itemsWithDefinition,
  structureEditable
} from '@ethicapp/teacher-helpers/item-corrections.js';
import { restartReason } from '@ethicapp/teacher-helpers/phase-restart.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import {
  ApplyToDesignField,
  CloseButton,
  CorrectionDesignResult,
  CorrectionError,
  CorrectionNote,
  CorrectionRestartConfirm,
  SaveButton
} from './CorrectionParts.jsx';
import { correctionsApi } from './correctionsApi.js';
import ModalDialog from './ModalDialog.jsx';
import { StructureFields, TextFields } from './SemanticDifferentialFields.jsx';
import { useCorrectionFlow } from './useCorrectionFlow.js';
import { useRestartImpact } from './useRestartImpact.js';

function ChangeSummary({ kind, plan }) {
  const { t } = useTranslation();
  let text = <span className="text-body-secondary">{t('corrections_change_none')}</span>;

  if (plan.action === CORRECTION_ACTIONS.REFUSED) {
    text = <span className="text-danger">{t('corrections_structural_note_finished')}</span>;
  } else if (plan.action === CORRECTION_ACTIONS.STRUCTURAL && plan.restart) {
    text = (
      <span className="text-warning-emphasis">
        <i className="fa-solid fa-rotate-left me-1" aria-hidden="true" />
        {t('corrections_change_structural_current')}
      </span>
    );
  } else if (plan.action === CORRECTION_ACTIONS.STRUCTURAL) {
    text = <span>{t('corrections_change_structural_pending')}</span>;
  } else if (kind === 'text') {
    text = <span>{t('corrections_change_text')}</span>;
  }
  return <p className="correction-change-summary" role="status">{text}</p>;
}

const STRUCTURE_NOTES = Object.freeze({
  [PHASE_STATUS.CURRENT]: 'corrections_structural_note_current',
  [PHASE_STATUS.PENDING]: 'corrections_structural_note_pending',
  [PHASE_STATUS.FINISHED]: 'corrections_structural_note_finished'
});

/**
 * The "Edit" dialog of one item of a phase (#1534, epic #1502), a port of
 * the AngularJS item-correction-modal (services/item-correction-dialog.service.js):
 * the item's texts, its structural fields with what changing them does, an
 * optional note and "Also apply to the original design".
 *
 * What it sends follows helpers/item-corrections.js: a text change of a
 * started phase's item instance or of a phase not started yet, or a
 * structural change with the phase's whole item list, which for the phase in
 * progress restarts the phase once the teacher confirms.
 *
 * - `phase`, `item`: a phase of activityDesignView() and one of its items,
 *   as they were when the dialog opened.
 * - `designPhases`: the snapshot's phases when the dialog opened.
 * - `onClose(result)`: correctionResult() of what was saved, or null.
 */
export default function ItemCorrectionDialog({
  store, phase, item, designId = null, designPhases = [], onClose, api = correctionsApi
}) {
  const { t } = useTranslation();
  const [before] = useState(() => structuredClone(item.definition ?? {}));
  const [definition, setDefinition] = useState(() => structuredClone(item.definition ?? {}));
  const [form, setForm] = useState({ reason: '', applyToDesign: false });
  // A phase not started stores no reason (the snapshot route keeps none).
  const takesReason = phase.status !== PHASE_STATUS.PENDING;
  const canChangeStructure = structureEditable(phase.status);

  const send = useCallback(({ action, restart, expectedStartedAt }) => {
    const body = structuredClone(definition);
    const reason = takesReason ? restartReason(form.reason) : null;
    if (action === CORRECTION_ACTIONS.TEXT_INSTANCE) {
      return api.correctItemInstance(store.sessionId, item.itemInstanceId,
        { definition: body, reason, applyToDesign: form.applyToDesign });
    }
    if (action === CORRECTION_ACTIONS.TEXT_SNAPSHOT) {
      return api.correctSnapshotItem(store.sessionId, phase.key, item.key,
        { definition: body, applyToDesign: form.applyToDesign });
    }
    return api.correctPhaseItems(store.sessionId, phase.key, {
      items: itemsWithDefinition(phase.snapshotItems, item.key, body),
      restart,
      reason,
      applyToDesign: form.applyToDesign,
      expectedStartedAt
    });
  }, [api, store, phase, item, definition, form, takesReason]);

  const flow = useCorrectionFlow({ store, phase, designId, designPhases, send, onClose });
  const { impact, loading } = useRestartImpact(store, flow.restartPhaseId, { api });
  const change = useMemo(
    () => classifyDefinitionChange(item.type, before, definition),
    [item.type, before, definition]
  );
  const plan = correctionPlan({ phaseStatus: phase.status, kind: change.kind });
  const canSave = !flow.submitting
    && plan.action !== CORRECTION_ACTIONS.NONE
    && plan.action !== CORRECTION_ACTIONS.REFUSED;

  let footer;
  if (flow.step === DIALOG_STEPS.EDIT) {
    footer = (
      <>
        <button type="button" className="btn btn-outline-secondary" disabled={flow.submitting} onClick={flow.close}>
          {t('cancel')}
        </button>
        <SaveButton submitting={flow.submitting} disabled={!canSave} onClick={() => flow.save(plan)} />
      </>
    );
  } else if (flow.step === DIALOG_STEPS.CONFIRM_RESTART) {
    footer = (
      <>
        <button type="button" className="btn btn-outline-secondary" disabled={flow.submitting} onClick={flow.backToEdit}>
          {t('corrections_back')}
        </button>
        <SaveButton
          tone="danger"
          label="corrections_restart_and_correct"
          submitting={flow.submitting}
          disabled={loading}
          onClick={flow.confirmRestart}
        />
      </>
    );
  } else {
    footer = <CloseButton onClick={flow.close} />;
  }

  return (
    <ModalDialog
      className="item-correction-dialog"
      title={t('corrections_item_dialog_title', { item: item.number, phase: phase.number })}
      busy={flow.submitting}
      onCancel={flow.close}
      footer={footer}
    >
      {flow.step === DIALOG_STEPS.EDIT && (
        <>
          {item.revision > 1 && (
            <p className="text-body-secondary correction-dialog-revision">
              {t('corrections_item_revision', { revision: item.revision })}
            </p>
          )}
          <TextFields
            definition={definition}
            disabled={flow.submitting}
            onChange={(patch) => setDefinition((current) => ({ ...current, ...patch }))}
          />
          <StructureFields
            definition={definition}
            disabled={!canChangeStructure || flow.submitting}
            onChange={setDefinition}
          >
            <p className="form-text mt-0">{t(STRUCTURE_NOTES[phase.status])}</p>
          </StructureFields>
          <ChangeSummary kind={change.kind} plan={plan} />
          {takesReason && (
            <CorrectionNote
              value={form.reason}
              disabled={flow.submitting}
              onChange={(reason) => setForm((current) => ({ ...current, reason }))}
            />
          )}
          <ApplyToDesignField
            checked={form.applyToDesign}
            disabled={flow.submitting}
            onChange={(applyToDesign) => setForm((current) => ({ ...current, applyToDesign }))}
          />
          <CorrectionError error={flow.error} />
        </>
      )}
      {flow.step === DIALOG_STEPS.CONFIRM_RESTART && (
        <CorrectionRestartConfirm phaseNumber={phase.number} impact={impact} loading={loading} error={flow.error} />
      )}
      {flow.step === DIALOG_STEPS.RESULT && (
        <CorrectionDesignResult result={flow.result} designView={flow.designView} />
      )}
    </ModalDialog>
  );
}
