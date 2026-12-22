// What the AngularJS design editor edits (epic #1321, #1329): the design's
// `ethicapp-design/v2` document, and beside it the row's column fields it
// shows (case, tags, language). The designs API returns a design as
// `{ design, ...row }` and saves `{ design, caseId, languageCode, tagIds }`
// (#1326), so the editor keeps the two apart and never writes a row field
// into the document.
import {
    DESIGN_V2_SCHEMA_VERSION,
} from "../../../../common/modules/design-templates/design-v2.template.js";
import {
    SEMANTIC_DIFFERENTIAL_TYPE,
} from "../../../../common/modules/design-templates/sd.template.js";

// The item types this editor edits. Converted ranking designs hold
// rankable-list items, which the editor cannot edit until the rankable list
// epic (decision D).
export const EDITABLE_ITEM_TYPES = Object.freeze([SEMANTIC_DIFFERENTIAL_TYPE]);

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * A copy of the design's document to edit, or null when the answer has none.
 * The answer is not changed.
 * @param {object|null} entry - A design of GET /designs or GET /designs/:id.
 * @returns {object|null}
 */
export function editorDocumentFromEntry(entry) {
    return isPlainObject(entry?.design) ? structuredClone(entry.design) : null;
}

/**
 * The column fields the editor shows and saves: the case, the tags (tag
 * objects; the catalog service sends their ids) and the language.
 * @param {object} entry - The design as GET /designs/:id returns it.
 * @param {{ tags?: object[] }|null} [listed] - The design as GET /designs
 *   lists it, which carries its tags.
 * @param {string} [fallbackLanguage]
 * @returns {{ caseId: number|null, tags: object[], languageCode: string|undefined }}
 */
export function editorColumnsFromEntry(entry, listed = null, fallbackLanguage = undefined) {
    const tags = Array.isArray(listed?.tags) ? listed.tags : entry?.tags;
    return {
        caseId:       entry?.caseId ?? listed?.caseId ?? null,
        tags:         Array.isArray(tags) ? structuredClone(tags) : [],
        languageCode: entry?.languageCode || listed?.languageCode || fallbackLanguage,
    };
}

/**
 * Whether the editor can edit the document: a v2 document whose items all
 * have a type the editor edits. Otherwise the reason, as a translation key.
 * For items of a type that is not available yet, the editor says what the
 * library's "Not available yet" badge and its tooltip say (#1331): `badgeKey`
 * and the tooltip's text as `reasonKey`.
 * @param {object|null} document
 * @returns {{ editable: true }
 *   | { editable: false, reasonKey: string, badgeKey?: string }}
 */
export function designEditorSupport(document) {
    if (!isPlainObject(document) || document.schemaVersion !== DESIGN_V2_SCHEMA_VERSION
        || !Array.isArray(document.phases)) {
        return { editable: false, reasonKey: "design_editor_not_v2" };
    }
    const unsupported = document.phases.some(phase => !Array.isArray(phase?.items)
        || phase.items.some(item => !EDITABLE_ITEM_TYPES.includes(item?.type)));
    if (unsupported) {
        return {
            editable:  false,
            reasonKey: "designs_unavailable_tooltip",
            badgeKey:  "designs_status_unavailable",
        };
    }
    return { editable: true };
}

/**
 * The keys of the document's phases and items in their order: it changes
 * when a phase or an item is added, deleted or moved, and not while texts
 * are typed.
 * @returns {string}
 */
export function designLayoutSignature(document) {
    const phases = Array.isArray(document?.phases) ? document.phases : [];
    return phases.map(phase => {
        const items = Array.isArray(phase?.items) ? phase.items : [];
        return `${phase?.key}:${items.map(item => item?.key).join(",")}`;
    }).join("|");
}
