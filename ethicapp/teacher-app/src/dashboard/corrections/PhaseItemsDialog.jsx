import { useCallback, useMemo, useState } from 'react';
import { DIALOG_STEPS } from '@ethicapp/teacher-helpers/correction-outcomes.js';
import { itemView } from '@ethicapp/teacher-helpers/dashboard-item-views.js';
import { CORRECTION_ACTIONS, PHASE_STATUS } from '@ethicapp/teacher-helpers/item-corrections.js';
import { itemLimitReachedNote } from '@ethicapp/teacher-helpers/item-type-limit-messages.js';
import {
  ADDED_ITEM_TYPE,
  addDraftItem,
  canAddDraftItem,
  canSubmitItemsChange,
  itemsDraft,
  moveDraftItem,
  phaseItemsChange,
  removeDraftItem
} from '@ethicapp/teacher-helpers/phase-item-corrections.js';
import { restartReason } from '@ethicapp/teacher-helpers/phase-restart.js';
import { toPlainText } from '@ethicapp/teacher-helpers/rich-text.js';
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

const STRUCTURE_NOTES = Object.freeze({
  [PHASE_STATUS.CURRENT]: 'corrections_structural_note_current',
  [PHASE_STATUS.PENDING]: 'corrections_structural_note_pending'
});

// An existing question on one line, as the Diseño tab lists it.
function summary(item) {
  const described = itemView(item?.type).describe(item?.definition);
  return toPlainText(described.text, described.contentType).replace(/\s+/gu, ' ').trim();
}

// The list after one of the draft helpers, which change the list they get.
function changed(items, edit) {
  const next = [...items];
  edit(next);
  return next;
}

function ItemsChangeSummary({ change }) {
  const { t } = useTranslation();

  return (
    <p className="correction-change-summary" role="status">
      {change.kind === 'none'
        ? <span className="text-body-secondary">{t('corrections_change_none')}</span>
        : (
          <span>
            {t('corrections_items_change_summary', { added: change.added.length, removed: change.removed.length })}
            {change.reordered && ` ${t('corrections_items_change_reordered')}`}
          </span>
        )}
    </p>
  );
}

/**
 * The "Edit questions" dialog of a phase (#1534, epic #1502), a port of the
 * AngularJS phase-items-modal (services/phase-items-dialog.service.js): a
 * structural change of the phase's item list. Questions are added (semantic
 * differential, the type the design editor adds, up to its limit per
 * phase), removed and reordered; a new question is written here, and an
 * existing one is changed with its own "Edit" dialog.
 *
 * It sends the whole list (PUT /activities/:sid/phases/:phase_id/items). For
 * a phase not started yet only the snapshot changes; for the phase in
 * progress the change restarts the phase once the teacher confirms.
 *
 * - `phase`: a phase of activityDesignView(), with its `snapshotItems`, as it
 *   was when the dialog opened.
 * - `designPhases`: the snapshot's phases when the dialog opened.
 * - `onClose(result)`: correctionResult() of what was saved, or null.
 */
export default function PhaseItemsDialog({
  store, phase, designId = null, designPhases = [], onClose, api = correctionsApi
}) {
  const { t } = useTranslation();
  const [before] = useState(() => itemsDraft(phase.snapshotItems));
  const [items, setItems] = useState(() => itemsDraft(phase.snapshotItems));
  const [form, setForm] = useState({ reason: '', applyToDesign: false });
  const beforeKeys = useMemo(() => new Set(before.map((item) => item.key)), [before]);
  const takesReason = phase.status === PHASE_STATUS.CURRENT;
  const limitNote = itemLimitReachedNote(ADDED_ITEM_TYPE);

  const send = useCallback(({ restart, expectedStartedAt }) => api.correctPhaseItems(store.sessionId, phase.key, {
    items: structuredClone(items),
    restart,
    reason: takesReason ? restartReason(form.reason) : null,
    applyToDesign: form.applyToDesign,
    expectedStartedAt
  }), [api, store, phase.key, items, form, takesReason]);

  const flow = useCorrectionFlow({ store, phase, designId, designPhases, send, onClose });
  const { impact, loading } = useRestartImpact(store, flow.restartPhaseId, { api });
  const change = useMemo(() => phaseItemsChange(before, items), [before, items]);
  const canSave = !flow.submitting && canSubmitItemsChange(before, items);
  const canAdd = !flow.submitting && canAddDraftItem(items);

  const move = (index, step) => setItems((current) => changed(current,
    (next) => moveDraftItem(next, index, index + step)));
  const editItem = (key, definition) => setItems((current) => current.map((item) => (
    item.key === key ? { ...item, definition } : item
  )));

  let footer;
  if (flow.step === DIALOG_STEPS.EDIT) {
    footer = (
      <>
        <button type="button" className="btn btn-outline-secondary" disabled={flow.submitting} onClick={flow.close}>
          {t('cancel')}
        </button>
        <SaveButton
          submitting={flow.submitting}
          disabled={!canSave}
          onClick={() => flow.save({
            action: CORRECTION_ACTIONS.STRUCTURAL,
            restart: phase.status === PHASE_STATUS.CURRENT
          })}
        />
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
      className="phase-items-dialog"
      title={t('corrections_items_dialog_title', { number: phase.number })}
      busy={flow.submitting}
      onCancel={flow.close}
      footer={footer}
    >
      {flow.step === DIALOG_STEPS.EDIT && (
        <>
          {STRUCTURE_NOTES[phase.status] && <p className="form-text mt-0">{t(STRUCTURE_NOTES[phase.status])}</p>}
          <p className="form-text">{t('corrections_items_help')}</p>

          <ol className="correction-items-list list-unstyled">
            {items.map((item, index) => {
              const number = index + 1;
              const isNew = !beforeKeys.has(item.key);
              return (
                <li className="correction-items-entry" key={item.key}>
                  <div className="correction-items-row">
                    <span className="correction-items-number">{t('dashboard_item_short', { number })}</span>
                    {isNew
                      ? <span className="dashboard-chip correction-items-new">{t('corrections_items_new')}</span>
                      : <span className="correction-items-text">{summary(item)}</span>}
                    <span className="correction-items-actions">
                      <button
                        type="button"
                        className="btn btn-outline-secondary btn-sm"
                        disabled={index === 0 || flow.submitting}
                        aria-label={t('corrections_items_move_up', { number })}
                        onClick={() => move(index, -1)}
                      >
                        <i className="fa-solid fa-arrow-up" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline-secondary btn-sm"
                        disabled={index === items.length - 1 || flow.submitting}
                        aria-label={t('corrections_items_move_down', { number })}
                        onClick={() => move(index, 1)}
                      >
                        <i className="fa-solid fa-arrow-down" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline-secondary btn-sm"
                        disabled={items.length <= 1 || flow.submitting}
                        aria-label={t('corrections_items_remove', { number })}
                        onClick={() => setItems((current) => changed(current, (next) => removeDraftItem(next, index)))}
                      >
                        <i className="fa-solid fa-trash text-danger" aria-hidden="true" />
                      </button>
                    </span>
                  </div>
                  {isNew && (
                    <div className="correction-items-new-editor">
                      <TextFields
                        definition={item.definition}
                        help={false}
                        disabled={flow.submitting}
                        onChange={(patch) => editItem(item.key, { ...item.definition, ...patch })}
                      />
                      <StructureFields
                        definition={item.definition}
                        disabled={flow.submitting}
                        onChange={(definition) => editItem(item.key, definition)}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>

          <p>
            <button
              type="button"
              className="btn btn-outline-secondary btn-sm"
              disabled={!canAdd}
              onClick={() => setItems((current) => changed(current, addDraftItem))}
            >
              <i className="fa-solid fa-plus me-1" aria-hidden="true" />
              {t('corrections_items_add')}
            </button>
            {limitNote && !canAdd && !flow.submitting && (
              <span className="form-text ms-2">{t(limitNote.key, limitNote.params)}</span>
            )}
          </p>

          <ItemsChangeSummary change={change} />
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
