// The design editor's store (#1555, epic #1505): the design being edited,
// its undo history, what is selected, and the operations of the editor's
// model (src/designs/model/, #1552) as actions. Plain JavaScript with no
// React: `getState()` and `subscribe(listener)` for useSyncExternalStore.
// See src/designs/README.md, "Editor store", for the API the editor's later
// sub-issues use (saving, 08; problems, 11).
//
// The history's snapshots are `{ document, columns }`: the ethicapp-design/v2
// document, and beside it the row's fields the editor changes, which a save
// sends on their own (designsApi.update):
//
//     columns: { caseId, case, languageCode, tags }
//
// `case` is the case object the editor shows (its title and authors), null
// for none; `tags` are tag objects, which a save sends as `tagIds`.
//
// Nothing is saved here. Changes stay in the store until the saving
// controller of sub-issue 08 saves them: it reads savePoint(), sends
// saveFieldsOf(point.snapshot, contentRevision), and calls markSaved() with
// the answer's revision and completeness (sub-issue 11).
import { isApiError } from '../../api/apiError.js';
import { designsApi as defaultDesignsApi } from '../api/designsApi.js';
import {
  addItem,
  addPhase,
  columnChange,
  createHistory,
  deleteItem,
  deletePhase,
  duplicateItem,
  duplicatePhase,
  editItem,
  editPhase,
  findItem,
  isDesignDocument,
  markSaved,
  moveItem,
  movePhase,
  recordChange,
  redo,
  savePoint,
  setField,
  undo,
  CHANGE_KINDS
} from '../model/index.js';
import {
  DESIGN_DATA_SELECTION,
  INSPECTOR_TABS,
  itemSelection,
  normalizeSelection,
  phaseSelection,
  selectionAfterChange
} from './editorSelection.js';

export const EDITOR_STATUS = Object.freeze({
  LOADING: 'loading',
  READY: 'ready',
  // GET /designs/:id answered 404: no such design, or not readable.
  NOT_FOUND: 'not-found',
  // Another teacher's public design: readable, not editable.
  NOT_OWNED: 'not-owned',
  // Not an ethicapp-design/v2 document.
  UNSUPPORTED: 'unsupported',
  FAILED: 'failed'
});

/** Why the store refused an action, beside the model's OPERATION_REFUSALS. */
export const EDITOR_REFUSALS = Object.freeze({
  // The editor is read-only (setReadOnly), as after a save refused with
  // DESIGN_CHANGED (sub-issue 08).
  READ_ONLY: 'read-only',
  // The case and the language of a design that activities use.
  COLUMNS_LOCKED: 'columns-locked',
  // The design has not loaded.
  NOT_READY: 'not-ready'
});

const LOCKED_COLUMNS = new Set(['caseId', 'languageCode']);

function columnsOf(entry, designCase) {
  const caseId = Number.isSafeInteger(entry?.caseId) ? entry.caseId : null;
  let caseObject = null;
  if (caseId !== null) {
    // designCase() failed (undefined) or named another case: keep the id.
    caseObject = designCase && Number(designCase.id) === caseId ? designCase : { id: caseId, title: `#${caseId}` };
  }
  return {
    caseId,
    case: caseObject,
    languageCode: typeof entry?.languageCode === 'string' ? entry.languageCode : null,
    tags: Array.isArray(entry?.tags) ? entry.tags : []
  };
}

function rowOf(entry) {
  return {
    visibility: entry.visibility ?? null,
    licenseCode: entry.licenseCode ?? null,
    attributionText: entry.attributionText ?? null,
    complete: typeof entry.complete === 'boolean' ? entry.complete : null,
    completenessErrors: Array.isArray(entry.completenessErrors) ? entry.completenessErrors : null,
    available: entry.available !== false,
    inUse: entry.inUse === true,
    userOwned: entry.userOwned !== false
  };
}

function statusOfEntry(entry) {
  if (!isDesignDocument(entry?.design)) {
    return EDITOR_STATUS.UNSUPPORTED;
  }
  return entry.userOwned === false ? EDITOR_STATUS.NOT_OWNED : EDITOR_STATUS.READY;
}

function sameTags(left, right) {
  return left.length === right.length && left.every((tag, index) => Number(tag?.id) === Number(right[index]?.id));
}

/**
 * What a save of `snapshot` sends to designsApi.update: the document and the
 * row's fields, with the content revision the save expects.
 * @param {{ document: object, columns: object }} snapshot
 * @param {number|null} contentRevision
 * @returns {{ design: object, caseId: number|null, languageCode: string|undefined,
 *     tagIds: number[], expectedContentRevision: number|null }}
 */
export function saveFieldsOf(snapshot, contentRevision) {
  const { document, columns } = snapshot;
  return {
    design: document,
    caseId: columns.caseId ?? null,
    languageCode: columns.languageCode ?? undefined,
    tagIds: columns.tags.map((tag) => tag.id),
    expectedContentRevision: contentRevision ?? null
  };
}

function initialState(designId) {
  return Object.freeze({
    designId,
    status: EDITOR_STATUS.LOADING,
    error: null,
    history: null,
    document: null,
    columns: null,
    row: null,
    columnsLocked: false,
    readOnly: false,
    contentRevision: null,
    languages: [],
    selection: DESIGN_DATA_SELECTION,
    lastApplied: null,
    lastRefusal: null,
    // Fields holding a value the server would refuse, by the field's own id:
    // `{ [sourceId]: { messageKey, params } }`. Saving waits while any is set
    // (sub-issue 08); the phase and item editors report them (09, 10).
    typingProblems: Object.freeze({}),
    // The question cards the teacher folded, by item key: `{ [itemKey]: true }`
    // (#1639). Every other card is open, so a card is open on load and when
    // its question is added or copied (a new key). Editor memory only: never
    // in the document, the undo history or a save, and a load forgets it.
    foldedItems: Object.freeze({})
  });
}

/**
 * Whether the card of question `itemKey` is open: every card is, until the
 * teacher folds it (`setItemFolded`, #1639).
 * @param {{ foldedItems: object }} state
 * @param {string} itemKey
 */
export function itemCardOpen(state, itemKey) {
  return state.foldedItems?.[itemKey] !== true;
}

/**
 * @param {{ designId: number, api?: object }} options - `api`: the designs
 *     API (createDesignsApi), the page's by default.
 */
export function createDesignEditorStore({ designId, api = defaultDesignsApi }) {
  let state = initialState(designId);
  const listeners = new Set();
  let loadCount = 0;

  function set(patch) {
    state = Object.freeze({ ...state, ...patch });
    listeners.forEach((listener) => listener());
  }

  // The state that follows a new history: the snapshot's parts beside it.
  function withHistory(history, extra = {}) {
    return { history, document: history.present.document, columns: history.present.columns, ...extra };
  }

  function refuse(reason, details = {}) {
    const refusal = { ok: false, reason, ...details };
    set({ lastRefusal: refusal });
    return refusal;
  }

  function guard() {
    if (state.status !== EDITOR_STATUS.READY) {
      return { ok: false, reason: EDITOR_REFUSALS.NOT_READY };
    }
    if (state.readOnly) {
      return refuse(EDITOR_REFUSALS.READ_ONLY);
    }
    return null;
  }

  // Records the change of a model operation, and moves the selection.
  function record(snapshot, change, selection) {
    const history = recordChange(state.history, snapshot, change);
    if (history === state.history) {
      return;
    }
    set(withHistory(history, {
      selection,
      lastApplied: { change, version: history.version },
      lastRefusal: null
    }));
  }

  // Runs a document operation of the model and records what it answers.
  function operate(run) {
    const blocked = guard();
    if (blocked) {
      return blocked;
    }
    const result = run(state.document);
    if (!result.ok) {
      set({ lastRefusal: result });
      return result;
    }
    if (result.change) {
      const snapshot = { document: result.document, columns: state.columns };
      record(snapshot, result.change, selectionAfterChange(result.document, state.selection, result.change));
    }
    return result;
  }

  function step(move, kind) {
    const blocked = guard();
    if (blocked) {
      return blocked;
    }
    const history = move(state.history);
    if (history === state.history) {
      return { ok: true, change: null };
    }
    // The change undone is the one that undo leaves in `future`.
    const entry = kind === CHANGE_KINDS.UNDO ? history.future.at(-1) : history.past.at(-1);
    const change = { kind, change: entry.change };
    set(withHistory(history, {
      selection: normalizeSelection(history.present.document, state.selection),
      lastApplied: { change, version: history.version },
      lastRefusal: null
    }));
    return { ok: true, change };
  }

  async function readEntry() {
    const [entry, designCase, languages] = await Promise.all([
      api.getWithTags(designId),
      // The case's title and authors; the design keeps its case if they fail.
      api.designCase(designId).catch(() => undefined),
      api.languages().catch(() => [])
    ]);
    return { entry, designCase, languages };
  }

  function loaded({ entry, designCase, languages }) {
    const status = statusOfEntry(entry);
    if (status !== EDITOR_STATUS.READY) {
      set({ ...initialState(designId), status });
      return;
    }
    const snapshot = { document: structuredClone(entry.design), columns: columnsOf(entry, designCase) };
    const history = createHistory(snapshot);
    const firstPhase = snapshot.document.phases[0];
    set(withHistory(history, {
      status,
      error: null,
      row: rowOf(entry),
      columnsLocked: entry.inUse === true,
      readOnly: false,
      contentRevision: entry.contentRevision ?? null,
      languages: Array.isArray(languages) ? languages : [],
      selection: firstPhase ? phaseSelection(firstPhase.key) : DESIGN_DATA_SELECTION,
      lastApplied: null,
      lastRefusal: null
    }));
  }

  const store = {
    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /**
     * Loads the design (GET /designs/:id with its tags, its case and the
     * languages), replacing whatever the store holds, history included. Also
     * what "Recargar el diseño" calls after a save refused with
     * DESIGN_CHANGED.
     */
    async load() {
      loadCount += 1;
      const current = loadCount;
      set({ ...initialState(designId), languages: state.languages });
      try {
        const read = await readEntry();
        if (current === loadCount) {
          loaded(read);
        }
      } catch (error) {
        if (current !== loadCount) {
          return;
        }
        const notFound = isApiError(error) && error.status === 404;
        set({ status: notFound ? EDITOR_STATUS.NOT_FOUND : EDITOR_STATUS.FAILED, error });
      }
    },

    // Selection

    selectDesignData() {
      set({ selection: DESIGN_DATA_SELECTION });
    },

    selectPhase(phaseKey) {
      set({ selection: normalizeSelection(state.document, phaseSelection(phaseKey)) });
    },

    selectItem(itemKey) {
      const found = findItem(state.document, itemKey);
      if (found) {
        set({ selection: itemSelection(found.phase.key, itemKey) });
      }
    },

    /**
     * Selects the question and opens its card (#1639), for a selection made
     * away from the card: the outline's question rows, and "Ir" of the
     * problems list.
     */
    revealItem(itemKey) {
      store.selectItem(itemKey);
      store.setItemFolded(itemKey, false);
    },

    /**
     * Folds (true) or opens (false) the card of question `itemKey`, leaving
     * the selection as it is (#1639). Also while read-only: it changes how
     * the editor shows the design, never the design.
     */
    setItemFolded(itemKey, folded) {
      const current = state.foldedItems;
      if ((folded === true) === (current[itemKey] === true)) {
        return;
      }
      const next = { ...current };
      if (folded === true) {
        next[itemKey] = true;
      } else {
        delete next[itemKey];
      }
      set({ foldedItems: Object.freeze(next) });
    },

    /** Shows `tab` ("phase" or "item") in the inspector, keeping the selection. */
    showInspectorTab(tab) {
      const { selection } = state;
      if (tab === INSPECTOR_TABS.ITEM && !selection.itemKey) {
        return;
      }
      if (selection.phaseKey && selection.tab !== tab) {
        set({ selection: { ...selection, tab } });
      }
    },

    // Phase operations (the model's phaseOperations.js)

    addPhase: () => operate((document) => addPhase(document)),
    duplicatePhase: (phaseKey) => operate((document) => duplicatePhase(document, phaseKey)),
    movePhase: (phaseKey, toIndex) => operate((document) => movePhase(document, phaseKey, toIndex)),
    deletePhase: (phaseKey) => operate((document) => deletePhase(document, phaseKey)),

    // Item operations (itemOperations.js). The editor moves questions within
    // their phase (decision 6); `toPhaseKey` keeps the model's move open.

    addItem: (phaseKey, itemType, options) => operate((document) => addItem(document, phaseKey, itemType, options)),
    duplicateItem: (itemKey) => operate((document) => duplicateItem(document, itemKey)),
    moveItem(itemKey, toIndex, { toPhaseKey } = {}) {
      return operate((document) => {
        const phaseKey = toPhaseKey ?? findItem(document, itemKey)?.phase.key;
        return moveItem(document, itemKey, phaseKey, toIndex);
      });
    },
    deleteItem: (itemKey) => operate((document) => deleteItem(document, itemKey)),

    // Field operations (fieldOperations.js)

    setField: (path, value, options) => operate((document) => setField(document, path, value, options)),
    editPhase: (phaseKey, edit, options) => operate((document) => editPhase(document, phaseKey, edit, options)),
    editItem: (itemKey, edit, options) => operate((document) => editItem(document, itemKey, edit, options)),

    /**
     * Changes one of the design's row fields: "caseId" (`value` the case
     * object, or null for none), "languageCode" (a language code) or
     * "tagIds" (`value` the tag objects). The case and the language of a
     * design in use are refused with COLUMNS_LOCKED.
     */
    setColumn(field, value) {
      const blocked = guard();
      if (blocked) {
        return blocked;
      }
      if (LOCKED_COLUMNS.has(field) && state.columnsLocked) {
        return refuse(EDITOR_REFUSALS.COLUMNS_LOCKED, { field });
      }
      const { columns } = state;
      let next;
      if (field === 'caseId') {
        const caseId = Number.isSafeInteger(value?.id) ? value.id : null;
        next = caseId === columns.caseId ? columns : { ...columns, caseId, case: caseId === null ? null : value };
      } else if (field === 'languageCode') {
        next = value === columns.languageCode ? columns : { ...columns, languageCode: value };
      } else if (field === 'tagIds') {
        const tags = Array.isArray(value) ? value : [];
        next = sameTags(tags, columns.tags) ? columns : { ...columns, tags };
      } else {
        throw new TypeError(`Not a design column: ${String(field)}`);
      }
      if (next === columns) {
        return { ok: true, change: null };
      }
      const change = columnChange(field);
      record({ document: state.document, columns: next }, change, state.selection);
      return { ok: true, change };
    },

    // History

    undo: () => step(undo, CHANGE_KINDS.UNDO),
    redo: () => step(redo, CHANGE_KINDS.REDO),

    // Saving (sub-issue 08)

    /**
     * What a save starting now sends: `{ version, snapshot }` (editHistory's
     * savePoint). Send saveFieldsOf(point.snapshot, getState().contentRevision).
     */
    savePoint: () => savePoint(state.history),

    /**
     * After the save of `point` succeeded: its snapshot is the saved one,
     * and `contentRevision`, the save's answer, is what the next save expects.
     * `complete` and `completenessErrors`, the completeness the save stored
     * (PATCH /designs/:id, #1559), replace the row's, for the problems list;
     * an answer without them keeps the row's.
     */
    markSaved(point, { contentRevision, complete, completenessErrors } = {}) {
      if (!state.history) {
        return;
      }
      const answered = Array.isArray(completenessErrors);
      set({
        history: markSaved(state.history, point),
        contentRevision: contentRevision ?? state.contentRevision,
        ...(answered && state.row
          ? {
            row: {
              ...state.row,
              complete: typeof complete === 'boolean' ? complete : completenessErrors.length === 0,
              completenessErrors
            }
          }
          : {})
      });
    },

    /** Stops (true) or allows again (false) every change. */
    setReadOnly(readOnly) {
      set({ readOnly: readOnly === true });
    },

    /** Locks the case and the language, as a save refused with DESIGN_CASE_LOCKED says. */
    lockColumns() {
      set({ columnsLocked: true });
    },

    /**
     * A field says it holds a value the server would refuse (`problem`:
     * `{ messageKey, params? }`), or that it no longer does (null). `sourceId`
     * is the field's own stable id, such as `${phaseKey}:duration`; a field
     * clears its problem when it unmounts. Saving waits while any problem is
     * set and the bar names the first one (sub-issue 08).
     * @param {string} sourceId
     * @param {{ messageKey: string, params?: object } | null} problem
     */
    reportTypingProblem(sourceId, problem) {
      const current = state.typingProblems;
      if (!problem) {
        if (!(sourceId in current)) {
          return;
        }
        const rest = { ...current };
        delete rest[sourceId];
        set({ typingProblems: Object.freeze(rest) });
        return;
      }
      const previous = current[sourceId];
      if (previous && previous.messageKey === problem.messageKey
          && JSON.stringify(previous.params ?? null) === JSON.stringify(problem.params ?? null)) {
        return;
      }
      set({ typingProblems: Object.freeze({ ...current, [sourceId]: Object.freeze({ ...problem }) }) });
    }
  };

  return store;
}
