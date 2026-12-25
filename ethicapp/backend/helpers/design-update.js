import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { DEFAULT_LANGUAGE_CODE } from "./sharing-policy-helper.js";

// Rules for PATCH /designs/:id (#730). A launched design can be edited (epic
// #1364, decision D): each activity runs the snapshot of the design it was
// launched with (`activity.design_snapshot`, #1368), so a save does not
// check whether activities use it. The snapshot holds the document only: the
// design's case and language stay columns of `designs` (roadmap #1294,
// decision 12), which running activities read live, so a design that has an
// activity keeps them (saveDesignContent(), review of wave 2). Archiving and
// sharing (`/archive`, `/toggle_public`) do not change the content:
// `/toggle_public` writes only the design's visibility, never its case_id,
// and never changes the case (#1009). A design that activities use is still
// never deleted (DELETE /designs/:id checks for activities).

// The content update, with the document's completeness (#1325): $9 complete
// and $10 completeness_errors. It runs whether or not activities use the
// design; no returned row means the design no longer exists. The content
// revision (V60, epic #1414 decision 9, #1434) rises only when the stored
// document differs from the saved one: the right-hand side reads the row as
// it was, and jsonb equality ignores key order, so a save without content
// changes does not count. No other write to `designs` changes it.
export const UPDATE_DESIGN_SQL = `
    UPDATE designs
    SET design = $1::jsonb,
        content_revision = content_revision
            + CASE WHEN design IS DISTINCT FROM $1::jsonb THEN 1 ELSE 0 END,
        case_id = $2,
        visibility = $4,
        public = $5,
        license_code = $6,
        attribution_text = $7,
        language_code = $8,
        complete = $9,
        completeness_errors = $10
    WHERE id = $3
    RETURNING id, content_revision
`;

export function designNotFoundRefusal() {
    return { status: 404, body: { status: "err", message: "Design not found" } };
}

function sameId(left, right) {
    return Number(left) === Number(right);
}

// Why the session user cannot update `existingDesign` (as read from
// `designs`: id, creator), as `{ status, body }`, or null when the update may
// proceed. Another teacher's design gets the same 404 as a missing one, so
// the answer does not reveal that it exists (#929, epic #923). A launched
// design may be updated (decision D).
export function designUpdateRefusal(existingDesign, sessionUid) {
    // rest-pg-2's singleSQL returns {} when no row matches.
    if (!existingDesign?.id || !sameId(sessionUid, existingDesign.creator)) {
        return designNotFoundRefusal();
    }

    return null;
}

export const DESIGN_CASE_LOCKED_CODE = "DESIGN_CASE_LOCKED";

const DESIGN_CASE_LOCKED_MESSAGES = Object.freeze({
    es_CL: "Este diseño tiene actividades, así que su caso y su idioma no se pueden cambiar. "
        + "El resto del diseño se puede editar.",
    en_US: "This design has activities, so its case and its language cannot be changed. "
        + "The rest of the design can be edited.",
});

// The canonical locale rule (AGENTS.md): Spanish only for a Spanish locale.
function normalizeLocale(value) {
    return /^es(?:[-_]|$)/iu.test(String(value ?? "").trim()) ? "es_CL" : "en_US";
}

/**
 * The 409 answer of PATCH /designs/:id when the save would change the case or
 * the language of a design that has activities.
 * @param {string} [locale] - The request's locale; Spanish gives es_CL, and
 *     anything else en_US.
 * @returns {{ status: number, body: { status: string, code: string, message: string } }}
 */
export function designCaseLockedRefusal(locale) {
    return {
        status: 409,
        body:   {
            status:  "err",
            code:    DESIGN_CASE_LOCKED_CODE,
            message: DESIGN_CASE_LOCKED_MESSAGES[normalizeLocale(locale)],
        },
    };
}

export const DESIGN_CHANGED_CODE = "DESIGN_CHANGED";

const DESIGN_CHANGED_MESSAGES = Object.freeze({
    es_CL: "El diseño cambió desde que se abrió, quizás por un cambio llevado desde una actividad. "
        + "No se guardó nada.",
    en_US: "The design changed since it was opened, possibly by a change carried from an activity. "
        + "Nothing was saved.",
});

/**
 * The 409 answer of PATCH /designs/:id when the request's
 * `expectedContentRevision` is not the design's content revision (#1438):
 * the design changed since the editor loaded it, and nothing was written.
 * @param {string} [locale] - The request's locale, as for designCaseLockedRefusal().
 * @param {number|null} contentRevision - The stored revision.
 * @returns {{ status: number,
 *     body: { error: string, code: string, contentRevision: number|null } }}
 */
export function designChangedRefusal(locale, contentRevision) {
    return {
        status: 409,
        body:   {
            error:           DESIGN_CHANGED_MESSAGES[normalizeLocale(locale)],
            code:            DESIGN_CHANGED_CODE,
            contentRevision: contentRevision ?? null,
        },
    };
}

export const INVALID_EXPECTED_CONTENT_REVISION_CODE = "INVALID_EXPECTED_CONTENT_REVISION";

const INVALID_EXPECTED_CONTENT_REVISION_MESSAGES = Object.freeze({
    es_CL: "expectedContentRevision debe ser un número entero positivo.",
    en_US: "expectedContentRevision must be a positive integer.",
});

/**
 * The 400 answer of PATCH /designs/:id when `expectedContentRevision` is not
 * a positive integer (#1438).
 * @param {string} [locale] - The request's locale, as for designCaseLockedRefusal().
 * @returns {{ status: number, body: { status: string, code: string, message: string } }}
 */
export function invalidExpectedContentRevisionRefusal(locale) {
    return {
        status: 400,
        body:   {
            status:  "err",
            code:    INVALID_EXPECTED_CONTENT_REVISION_CODE,
            message: INVALID_EXPECTED_CONTENT_REVISION_MESSAGES[normalizeLocale(locale)],
        },
    };
}

/**
 * Reads PATCH /designs/:id's optional `expectedContentRevision` (#1438).
 * Left out, the save keeps today's behavior; given, it must be a positive
 * integer, a JSON number. Anything else, null included, is invalid.
 * @param {unknown} value
 * @returns {{ valid: boolean, revision: number|undefined }}
 */
export function parseExpectedContentRevision(value) {
    if (value === undefined) {
        return { valid: true, revision: undefined };
    }
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 1) {
        return { valid: true, revision: value };
    }
    return { valid: false, revision: undefined };
}

function sameCaseId(left, right) {
    const stored = left ?? null;
    const requested = right ?? null;
    return stored === null || requested === null ? stored === requested : sameId(stored, requested);
}

/**
 * Whether a save changes the design's case (clearing it included) or its
 * language, compared with the stored row. A design stored without a language
 * has the default one, as the designs API and the activity locale read it.
 * @param {{ case_id: number|null, language_code: string|null }} stored
 * @param {{ caseId: number|null, languageCode: string|null }} requested
 * @returns {boolean}
 */
export function changesCaseOrLanguage(stored, { caseId, languageCode }) {
    const storedLanguage = stored.language_code || DEFAULT_LANGUAGE_CODE;
    return !sameCaseId(stored.case_id, caseId)
        || storedLanguage !== (languageCode || DEFAULT_LANGUAGE_CODE);
}

// $1 design id. Locks the design's row: a launch locks it too before it
// inserts the activity, and copies its content revision.
export const LOCK_DESIGN_COLUMNS_SQL = `
    SELECT case_id, language_code, content_revision
    FROM designs
    WHERE id = $1
    FOR UPDATE
`;

// $1 design id. Run as a statement of its own once the row is locked, so it
// sees the activity of a launch that committed while the save waited.
export const DESIGN_HAS_ACTIVITY_SQL = `
    SELECT EXISTS (
        SELECT 1
        FROM activity
        WHERE activity.design = $1
    ) AS launched
`;

// $1 session id, $2 design id. Locks the row of the session's activity
// launched from the design, after the design's row (a carry, #1434).
export const LOCK_ACTIVITY_DESIGN_REVISION_SQL = `
    SELECT design_revision
    FROM activity
    WHERE session = $1
      AND design = $2
    FOR UPDATE
`;

// $1 session id, $2 design id, $3 the design's content revision after the
// carry's save.
export const SET_ACTIVITY_DESIGN_REVISION_SQL = `
    UPDATE activity
    SET design_revision = $3
    WHERE session = $1
      AND design = $2
`;

export function positiveIntegerOrNull(value) {
    const number = Number(value);
    return value !== null && value !== undefined && Number.isSafeInteger(number) && number >= 1
        ? number
        : null;
}

/**
 * Whether a carry may save the design (epic #1414 decision 9, #1434): the
 * activity's `design_revision` is the design's `content_revision` in the
 * locked row, and that is the revision the carry read the document at. A
 * NULL revision (an activity launched before V60) never matches.
 *
 * @param {{ content_revision: number|string }} stored - The locked design row.
 * @param {{ design_revision: number|string|null }|undefined} activity - The
 *     locked activity row, undefined when the session has no activity of
 *     the design.
 * @param {number} expectedRevision
 * @returns {boolean}
 */
export function carryRevisionMatches(stored, activity, expectedRevision) {
    const designRevision = positiveIntegerOrNull(stored?.content_revision);
    return designRevision !== null
        && positiveIntegerOrNull(activity?.design_revision) === designRevision
        && positiveIntegerOrNull(expectedRevision) === designRevision;
}

async function defaultConnect() {
    const db = await rpg2.getDBInstance(config.dbconnString);
    return db.connect();
}

/**
 * Writes a design's content and columns (UPDATE_DESIGN_SQL) in one
 * transaction, unless the design has an activity and the save changes its
 * case or its language. The content revision rises when the document
 * changes.
 *
 * The transaction locks the design's row first, then checks its activities in
 * a statement of its own. A launch locks the same row before it inserts its
 * activity, so either the launch commits first and the check sees its
 * activity, or it waits until the save commits. The stored case and language
 * compared are the ones of the locked row.
 *
 * A save that names the revision its document was edited from
 * (`save.expectedContentRevision`, #1438) is written only while it is the
 * locked row's `content_revision`; otherwise nothing is written, and the
 * answer is `design-changed` with the stored revision. Without it the save
 * writes whatever the row holds, as before.
 *
 * A carry of an activity's correction (`save.carry`, #1434) is a
 * compare-and-swap on the content revision: once the design's row is locked,
 * the transaction locks the activity's row and saves only while
 * carryRevisionMatches(); otherwise it writes nothing and answers
 * `design-changed`. A save stores the design's new revision as the
 * activity's `design_revision`, so the activity's next carry still matches
 * and any other activity's no longer does. A manual save waiting for the
 * same lock raises the revision after the carry commits, and a carry waiting
 * for a manual save finds the revision raised.
 *
 * @param {Object} save
 * @param {number} save.designId
 * @param {Object} save.document - The document to store.
 * @param {number|null} save.caseId
 * @param {string} save.visibility
 * @param {boolean} save.isPublic
 * @param {string} save.licenseCode
 * @param {string|null} save.attributionText
 * @param {string} save.languageCode
 * @param {boolean} save.complete
 * @param {Object[]} save.completenessErrors
 * @param {number} [save.expectedContentRevision] - For an editor's save: the
 *     content revision the document was edited from (#1438).
 * @param {{ sessionId: number, expectedRevision: number }} [save.carry] - For
 *     a carry: the activity's session and the design's content revision the
 *     carried document was computed from.
 * @param {Object} [dependencies]
 * @param {() => Promise<{ query: Function, release: Function }>} [dependencies.connect]
 * @returns {Promise<{ saved: true, contentRevision: number|null }
 *     |{ saved: false, reason: "not-found"|"case-locked"|"design-changed",
 *        contentRevision?: number|null }>} `contentRevision` comes with
 *     `design-changed` for a save with `expectedContentRevision`.
 */
export async function saveDesignContent(save, { connect = defaultConnect } = {}) {
    const client = await connect();
    try {
        await client.query("BEGIN");
        const { rows: [stored] = [] } = await client.query(LOCK_DESIGN_COLUMNS_SQL, [
            save.designId,
        ]);
        if (stored && save.expectedContentRevision !== undefined) {
            const storedRevision = positiveIntegerOrNull(stored.content_revision);
            if (storedRevision !== positiveIntegerOrNull(save.expectedContentRevision)) {
                await client.query("ROLLBACK");
                return { saved: false, reason: "design-changed", contentRevision: storedRevision };
            }
        }
        if (stored && save.carry) {
            const { rows: [activity] = [] } = await client.query(
                LOCK_ACTIVITY_DESIGN_REVISION_SQL, [save.carry.sessionId, save.designId]);
            if (!carryRevisionMatches(stored, activity, save.carry.expectedRevision)) {
                await client.query("ROLLBACK");
                return { saved: false, reason: "design-changed" };
            }
        }
        if (stored && changesCaseOrLanguage(stored, save)) {
            const { rows: [activity] = [] } = await client.query(DESIGN_HAS_ACTIVITY_SQL, [
                save.designId,
            ]);
            if (activity?.launched === true) {
                await client.query("ROLLBACK");
                return { saved: false, reason: "case-locked" };
            }
        }

        const { rows: updated = [] } = await client.query(UPDATE_DESIGN_SQL, [
            JSON.stringify(save.document),
            save.caseId,
            save.designId,
            save.visibility,
            save.isPublic,
            save.licenseCode,
            save.attributionText,
            save.languageCode,
            save.complete,
            JSON.stringify(save.completenessErrors),
        ]);
        if (updated.length === 0) {
            await client.query("COMMIT");
            return { saved: false, reason: "not-found" };
        }
        const contentRevision = positiveIntegerOrNull(updated[0].content_revision);
        if (save.carry) {
            await client.query(SET_ACTIVITY_DESIGN_REVISION_SQL,
                [save.carry.sessionId, save.designId, contentRevision]);
        }
        await client.query("COMMIT");
        return { saved: true, contentRevision };
    } catch (error) {
        await client.query("ROLLBACK").catch((rollbackError) => {
            console.error("Error rolling back a design save:", rollbackError);
        });
        throw error;
    } finally {
        client.release();
    }
}
