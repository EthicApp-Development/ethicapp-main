// The AngularJS design editor's object and the designs API (#1326, epic
// #1321). The API returns a design as its document beside the row's fields,
// `{ design, id, caseId, languageCode, tags, ... }`, and saves the document
// from `design` and the column fields from their own fields. The editor still
// edits one object that holds the document and a few of the row's fields
// (`dec.design.caseId`, `dec.design.tags`, `dec.design.languageCode`,
// `dec.design.locked`): these functions build that object from a listed
// design, and split it back into the document and the column fields when it
// is saved, so no row field reaches the stored document.
//
// Making the editor edit v2 documents, and dropping this object, is #1329.

/** The row's fields the editor reads and edits beside the document. */
export const EDITOR_ROW_FIELDS = Object.freeze([
    "id",
    "caseId",
    "tags",
    "languageCode",
    "locked",
    "userOwned",
    "visibility",
    "archived",
]);

/**
 * The editor's object for a listed design: a deep copy of its document with
 * the row's fields of EDITOR_ROW_FIELDS. The listed design is not changed.
 * @param {object} entry - A design of GET /designs.
 * @returns {object|null}
 */
export function editableDesignFromEntry(entry) {
    if (!entry || typeof entry !== "object") {
        return null;
    }
    const document = entry.design && typeof entry.design === "object"
        ? structuredClone(entry.design)
        : {};
    const editable = { ...document };
    for (const field of EDITOR_ROW_FIELDS) {
        editable[field] = structuredClone(entry[field]);
    }
    editable.tags = Array.isArray(editable.tags) ? editable.tags : [];
    editable.caseId = editable.caseId ?? null;
    return editable;
}

/**
 * The document to save from the editor's object: the object without the
 * row's fields. The object is not changed.
 */
export function documentFromEditableDesign(editable) {
    const document = { ...editable };
    for (const field of EDITOR_ROW_FIELDS) {
        delete document[field];
    }
    return document;
}

/**
 * The column fields to save from the editor's object: its case, language and
 * tags (as tag objects; the catalog service sends their ids).
 * @returns {{ caseId: number|null, languageCode: string|undefined, tags: object[] }}
 */
export function columnsFromEditableDesign(editable) {
    return {
        caseId:       editable?.caseId ?? null,
        languageCode: editable?.languageCode,
        tags:         Array.isArray(editable?.tags) ? editable.tags : [],
    };
}
