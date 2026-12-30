// The design editor's slots (#1555, epic #1505): the parts its later
// sub-issues fill. Each slot is a component in the folder of the sub-issue
// that owns it, so each lane changes its own files; the editor's layout
// renders them where the proposal draws them (docs/design/design-editor/).
// Every slot gets the store (its actions) and the state (a snapshot); the
// other props are listed beside each one.
import ItemCardBody from './items/ItemCardBody.jsx';
import ItemInspector from './items/ItemInspector.jsx';
import ItemTypePicker from './items/ItemTypePicker.jsx';
import PhaseChips from './phase/PhaseChips.jsx';
import PhaseInspector from './phase/PhaseInspector.jsx';
import PhaseInstructions from './phase/PhaseInstructions.jsx';
import PreviewButton from './preview/PreviewButton.jsx';
import ItemProblemsMark from './problems/ItemProblemsMark.jsx';
import PhaseProblemsMark from './problems/PhaseProblemsMark.jsx';
import ProblemsCounter from './problems/ProblemsCounter.jsx';
import SaveState from './saving/SaveState.jsx';

export const DEFAULT_EDITOR_SLOTS = Object.freeze({
  // The editor bar. 08 (#1556): `{ store, state }`.
  SaveState,
  // The editor bar. 11 (#1559): `{ store, state }`.
  ProblemsCounter,
  // The editor bar. 12 (#1560): `{ store, state }`.
  PreviewButton,
  // The outline's phase rows and the phase pills. 11: `{ state, phaseKey, phaseNumber }`.
  PhaseProblemsMark,
  // The outline's question rows and the question cards. 11: `{ state, itemKey }`.
  ItemProblemsMark,
  // Under the phase header. 09 (#1557): `{ store, state, phase, phaseIndex, onOpenSettings }`.
  PhaseChips,
  // The phase area, above the questions. 09: `{ store, state, phase, phaseIndex }`.
  PhaseInstructions,
  // The inspector's "Fase" tab. 09: `{ store, state, phase, phaseIndex }`.
  PhaseInspector,
  // The open question card. 10 (#1558): `{ store, state, phase, item, itemIndex }`.
  ItemCardBody,
  // The inspector's "Pregunta" tab. 10: `{ store, state, phase, item, itemIndex }`.
  ItemInspector,
  // "Agregar pregunta". 10: `{ store, state, phase }`.
  ItemTypePicker
});
