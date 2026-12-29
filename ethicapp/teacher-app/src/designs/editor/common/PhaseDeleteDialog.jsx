import ModalDialog from '../../../dashboard/corrections/ModalDialog.jsx';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { itemTypeLabel } from '../items/itemTypeLabels.js';
import { phaseDeletionView } from '../phaseDeletion.js';

function joinNumbers(numbers) {
  return numbers.join(', ');
}

function goesWith(view, t) {
  const list = view.items
    .map((item) => `${t('design_editor_item_code', { number: item.itemNumber })} ${t(itemTypeLabel(item.itemType).labelKey).toLowerCase()}`)
    .join(', ');
  const lines = [];
  if (view.items.length === 0) {
    lines.push(t('design_editor_delete_phase_instructions'));
  } else if (view.items.length === 1) {
    lines.push(t('design_editor_delete_phase_instructions_item', { list }));
  } else {
    lines.push(t('design_editor_delete_phase_instructions_items', { count: view.items.length, list }));
  }
  if (view.serviceIds.length > 0) {
    lines.push(t('design_editor_delete_phase_services', { services: view.serviceIds.join(', ') }));
  }
  return lines;
}

function changesElsewhere(view, t) {
  const lines = view.stopsShowing.map((number) => (
    t('design_editor_delete_phase_stops_showing', { number, deleted: view.phaseNumber })
  ));
  if (view.preserveLost.length > 0) {
    lines.push(t('design_editor_delete_phase_preserve_lost', { numbers: joinNumbers(view.preserveLost) }));
  }
  if (view.renumber?.first === view.renumber?.last) {
    lines.push(t('design_editor_delete_phase_renumber_one', { from: view.renumber.first, to: view.renumber.first - 1 }));
  } else if (view.renumber) {
    lines.push(t('design_editor_delete_phase_renumber_many', {
      first: view.renumber.first,
      last: view.renumber.last,
      newFirst: view.renumber.first - 1,
      newLast: view.renumber.last - 1
    }));
  }
  return lines;
}

/**
 * The confirmation before deleting a phase (#1555, frame E of
 * docs/design/design-editor/), from the outline's menu or the phase header:
 * what goes with the phase and what changes in the others.
 */
export default function PhaseDeleteDialog({ document, phaseKey, onConfirm, onCancel }) {
  const { t } = useTranslation();
  const view = phaseDeletionView(document, phaseKey);
  if (!view) {
    return null;
  }
  const elsewhere = changesElsewhere(view, t);

  return (
    <ModalDialog
      title={t('design_editor_delete_phase_title', { number: view.phaseNumber })}
      onCancel={onCancel}
      className="design-editor-dialog"
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onCancel}>{t('cancel')}</button>
          <button type="button" className="btn btn-danger" data-autofocus onClick={onConfirm}>
            {t('design_editor_delete_phase_confirm')}
          </button>
        </>
      )}
    >
      <p className="mb-1">{t('design_editor_delete_phase_goes')}</p>
      <ul>
        {goesWith(view, t).map((line) => <li key={line}>{line}</li>)}
      </ul>
      {elsewhere.length > 0 && (
        <>
          <p className="mb-1">{t('design_editor_delete_phase_changes')}</p>
          <ul className="mb-0">
            {elsewhere.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </>
      )}
    </ModalDialog>
  );
}
