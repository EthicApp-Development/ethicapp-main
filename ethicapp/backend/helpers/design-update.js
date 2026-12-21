// Rules for PATCH /designs/:id (#730). A launched design can be edited (epic
// #1364, decision D): each activity runs the snapshot of the design it was
// launched with (`activity.design_snapshot`, #1368), so a save no longer
// checks `designs.locked`. Archiving and sharing (`/archive`,
// `/toggle_public`) do not change the content: `/toggle_public` writes only
// the design's visibility, never its case_id, and never changes the case
// (#1009). A design that activities use is still never deleted
// (DELETE /designs/:id checks for activities, not for the lock).

export const DESIGN_LOCKED_CODE = "DESIGN_LOCKED";

// The content update, with the document's completeness (#1325): $9 complete
// and $10 completeness_errors. It runs whatever `designs.locked` says; no
// returned row means the design no longer exists.
export const UPDATE_DESIGN_SQL = `
    UPDATE designs
    SET design = $1,
        case_id = $2,
        visibility = $4,
        public = $5,
        license_code = $6,
        attribution_text = $7,
        language_code = $8,
        complete = $9,
        completeness_errors = $10
    WHERE id = $3
    RETURNING id
`;

// The design analyses' refusal while a launch has locked the design
// (controllers/design-analyses.js): until #1369 copies the analyses into each
// activity, launched activities read their design's analyses, which must not
// change. Saves of the design no longer answer it.
export function designLockedRefusal() {
    return {
        status: 409,
        body:   {
            status:  "err",
            code:    DESIGN_LOCKED_CODE,
            message: "This design is used by an activity, so its analyses cannot change.",
        },
    };
}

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
