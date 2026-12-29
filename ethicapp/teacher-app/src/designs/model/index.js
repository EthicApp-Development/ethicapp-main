// The design editor's document model (#1552, epic #1505): plain functions
// over ethicapp-design/v2 documents, with no React. See ../README.md.
export { OPERATION_REFUSALS } from './operationResults.js';
export {
  CHANGE_KINDS,
  DESIGN_COLUMNS,
  columnChange,
  continuesTyping,
  isStructuralChange
} from './changes.js';
export {
  ITEM_LABEL_LENGTH,
  findItem,
  findPhase,
  isDesignDocument,
  itemLabel,
  phaseDeletionImpact
} from './designDocument.js';
export { ADDABLE_ITEM_TYPES, isAddableItemType, newItemOfType } from './itemTemplates.js';
export { addPhase, deletePhase, duplicatePhase, movePhase } from './phaseOperations.js';
export {
  addItem,
  addItemRefusal,
  deleteItem,
  duplicateItem,
  duplicateItemRefusal,
  moveItem,
  moveItemRefusal
} from './itemOperations.js';
export { editItem, editPhase, setField } from './fieldOperations.js';
export {
  DEFAULT_HISTORY_LIMIT,
  canRedo,
  canUndo,
  createHistory,
  hasUnsavedChanges,
  lastChange,
  markSaved,
  recordChange,
  redo,
  savePoint,
  undo,
  unsavedChanges
} from './editHistory.js';
