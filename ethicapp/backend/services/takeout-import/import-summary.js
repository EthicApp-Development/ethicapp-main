/**
 * The summary of a takeout import (epic #1460, decision 2): what the import
 * did with each item of the package, stored in takeout_imports.summary when
 * the import completes, exposed by the import API (#1465) and shown on the
 * teacher's profile page (#1466).
 *
 * Shape (`takeout-import-summary/v1`):
 *
 *   {
 *     schemaVersion: "takeout-import-summary/v1",
 *     format: "ethicapp-takeout/v1" | "ethicapp-takeout/v2",
 *     counts: { cases, designs, leftOutDesigns, activities },
 *     cases: [{
 *       sourceUuid,    // the case's UUID in the package
 *       uuid,          // the local case's UUID, null when the case failed
 *       title,         // the envelope's title, the teacher's own text
 *       outcome,       // CASE_IMPORT_OUTCOMES
 *       reasons,       // CASE_IMPORT_REASONS, in a fixed order; may be empty
 *       droppedTags,   // [{ taxonomyCode, categoryCode, tagCode, reason }]
 *     }],
 *     designs: [{
 *       sourceUuid, uuid, title, outcome, reasons, droppedTags, // as for cases,
 *                      // with DESIGN_IMPORT_OUTCOMES and DESIGN_IMPORT_REASONS
 *       caseUuid,      // the local case the design was linked to, or null
 *       missingCase,   // { caseUuid, title, included } of the package's
 *                      // case the design could not be linked to, or null
 *       upgradeWarnings,        // [{ code, path }] of the v1 conversion
 *       completenessErrors,     // [{ code, path }] of the stored document
 *       unregisteredServiceIds, // enabled AI service ids this installation
 *                               // does not register, kept in the document
 *       documentErrors,         // [{ code, path }] that kept the design out
 *     }],
 *     droppedTags: [{ taxonomyCode, categoryCode, tagCode, reason }],
 *     unregisteredServiceIds: [string],
 *     outcomeCounts: {   // #1465
 *       cases:      { imported, imported-as-copy, already-present, failed },
 *       designs:    { imported, imported-as-copy, already-present, failed,
 *                     left-out },
 *       activities: { not-imported },
 *     },
 *   }
 *
 * - `counts` are the package's: the cases and designs the import processes,
 *   the designs the export left out, and the activity documents, which an
 *   import never imports (roadmap #1294 decision 10).
 * - `cases` follows the package's order. A case's `droppedTags` are the tags
 *   the target installation lacks or does not allow on cases;
 *   the top-level `droppedTags` lists each dropped tag once, whatever item
 *   dropped it, for a compact listing.
 * - `designs` (#1464) follows the package's order, then lists the designs
 *   the export left out (`left-out`, in the manifest's order). The
 *   top-level `unregisteredServiceIds` lists each unregistered id once.
 * - An import run again after its lease ended records the same summary as
 *   an uninterrupted run: it reuses each item's stored entry
 *   (import-checkpoints.js).
 * - `outcomeCounts` (#1465, additive) counts the entries by outcome, every
 *   outcome present, 0 when none: for cases, for designs (left-out ones
 *   included), and for the package's activities, all `not-imported`
 *   (`counts.activities`). The import API returns it with the summary for
 *   the teacher's totals.
 * - Outcomes, reasons and tag reasons are stable kebab-case codes for the
 *   UI to translate, never messages. The only text a summary holds is the
 *   titles of the teacher's own package (items and missing cases), and
 *   codes: tag codes, AI service ids, and the codes and JSON Pointers of
 *   validation findings, never the values they found (V62, note 5).
 */

export const IMPORT_SUMMARY_SCHEMA_VERSION = "takeout-import-summary/v1";

export const CASE_IMPORT_OUTCOMES = Object.freeze({
    // Created with the package's UUID.
    IMPORTED:         "imported",
    // The package's UUID belongs to another teacher's case: created with a
    // new UUID, derived from the importing teacher and the package's UUID
    // (derivedItemUuid in case-import-plan.js).
    IMPORTED_AS_COPY: "imported-as-copy",
    // The teacher already has a case with the package's UUID, or the copy
    // an earlier import of the same package made under the derived UUID; it
    // was left untouched (epic decision 4).
    ALREADY_PRESENT:  "already-present",
    // Nothing of the case was written; `reasons` says why.
    FAILED:           "failed",
});

// In the order a case's `reasons` lists them.
export const CASE_IMPORT_REASONS = Object.freeze({
    // The envelope has no PDF (`files.pdf: null`): imported without one.
    PDF_MISSING:            "pdf-missing",
    // At least one tag was dropped; see the case's `droppedTags`.
    TAGS_DROPPED:           "tags-dropped",
    // The case's language is not a language of this installation: imported
    // without a language.
    LANGUAGE_UNKNOWN:       "language-unknown",
    // The license of the case it was copied from (lineage) is not a license
    // of this installation: imported without that snapshot.
    SOURCE_LICENSE_UNKNOWN: "source-license-unknown",
    // Failure: the case's license is not a license of this installation. The
    // case is not imported rather than imported under a license its author
    // did not choose.
    LICENSE_UNKNOWN:        "license-unknown",
    // Failure: the UUID the copy would take is in use by another teacher's
    // case, or another case took the package's UUID while this one was
    // being written.
    UUID_CONFLICT:          "uuid-conflict",
    // Failure: the PDF could not be written to the case's upload directory.
    PDF_WRITE_FAILED:       "pdf-write-failed",
    // Failure: the database refused the case's rows.
    WRITE_FAILED:           "write-failed",
});

const REASON_ORDER = Object.values(CASE_IMPORT_REASONS);

export const DROPPED_TAG_REASONS = Object.freeze({
    // No tag with these taxonomy, category and tag codes.
    UNKNOWN:    "tag-unknown",
    // The tag exists but is inactive or not usable for the kind of item.
    NOT_USABLE: "tag-not-usable",
});

/** A case's reasons, without duplicates, in REASON_ORDER. */
export function orderReasons(reasons) {
    const present = new Set(reasons);
    return REASON_ORDER.filter(reason => present.has(reason));
}

function droppedTagsOf(droppedTags) {
    return droppedTags.map(tag => ({
        taxonomyCode: tag.taxonomyCode,
        categoryCode: tag.categoryCode,
        tagCode:      tag.tagCode,
        reason:       tag.reason,
    }));
}

/**
 * One case's summary entry.
 * @param {Object} entry
 * @param {string} entry.sourceUuid
 * @param {string|null} entry.uuid
 * @param {string} entry.title
 * @param {string} entry.outcome - One of CASE_IMPORT_OUTCOMES.
 * @param {string[]} [entry.reasons]
 * @param {Array<object>} [entry.droppedTags]
 */
export function caseSummaryEntry({
    sourceUuid, uuid, title, outcome, reasons = [], droppedTags = [],
}) {
    return {
        sourceUuid,
        uuid:        uuid ?? null,
        title:       typeof title === "string" ? title : "",
        outcome,
        reasons:     orderReasons(reasons),
        droppedTags: droppedTagsOf(droppedTags),
    };
}

export const DESIGN_IMPORT_OUTCOMES = Object.freeze({
    // Created with the package's UUID.
    IMPORTED:         "imported",
    // The package's UUID belongs to another teacher's design: created with
    // a UUID derived from the importing teacher and the package's UUID.
    IMPORTED_AS_COPY: "imported-as-copy",
    // The teacher already has a design with the package's UUID, or the copy
    // an earlier import of the same package made; left untouched.
    ALREADY_PRESENT:  "already-present",
    // Nothing of the design was written; `reasons` says why.
    FAILED:           "failed",
    // The source installation could not export the design (`exported:
    // false` in a v2 manifest); the package holds only its title and errors.
    LEFT_OUT:         "left-out",
});

// In the order a design's `reasons` lists them.
export const DESIGN_IMPORT_REASONS = Object.freeze({
    // The design's case could not be linked, so the design was imported
    // without a case; `missingCase` names it. An included case that failed
    // or was deleted, or a referenced case this installation lacks or the
    // teacher cannot read.
    CASE_MISSING:           "case-missing",
    // The document was converted from ethicapp-v1 (by the import, or by the
    // export of a design stored as v1) with warnings; see `upgradeWarnings`.
    UPGRADE_WARNINGS:       "upgrade-warnings",
    // The stored document is not complete; see `completenessErrors`. The
    // teacher completes it in the editor before launching it.
    INCOMPLETE:             "incomplete",
    // Enabled AI services this installation does not register; kept in the
    // document, listed in `unregisteredServiceIds`.
    SERVICES_UNREGISTERED:  "services-unregistered",
    // At least one tag was dropped; see the design's `droppedTags`.
    TAGS_DROPPED:           "tags-dropped",
    // The design's language is not a language of this installation:
    // imported without a language.
    LANGUAGE_UNKNOWN:       "language-unknown",
    // The license of the design it was copied from (lineage) is not a
    // license of this installation: imported without that snapshot.
    SOURCE_LICENSE_UNKNOWN: "source-license-unknown",
    // Failure: an ethicapp-v1 document could not be converted into a valid
    // ethicapp-design/v2 document; see `documentErrors`.
    UPGRADE_FAILED:         "upgrade-failed",
    // Failure: the ethicapp-design/v2 document has shape errors under this
    // installation's item type registry (an unknown item type, a definition
    // it refuses); see `documentErrors`.
    DOCUMENT_INVALID:       "document-invalid",
    // Failure: the design's license is not a license of this installation.
    LICENSE_UNKNOWN:        "license-unknown",
    // Failure: the UUID the copy would take is in use by another teacher's
    // design, or another design took the UUID while this one was written.
    UUID_CONFLICT:          "uuid-conflict",
    // Failure: the database refused the design's rows.
    WRITE_FAILED:           "write-failed",
    // Left out: the source installation did not export the design; see
    // `documentErrors`, the manifest's errors.
    NOT_EXPORTED:           "not-exported",
});

const DESIGN_REASON_ORDER = Object.values(DESIGN_IMPORT_REASONS);

// The outcome of every activity document of the package: an import never
// imports activities (roadmap #1294 decision 10).
export const ACTIVITY_IMPORT_OUTCOMES = Object.freeze({
    NOT_IMPORTED: "not-imported",
});

function orderDesignReasons(reasons) {
    const present = new Set(reasons);
    return DESIGN_REASON_ORDER.filter(reason => present.has(reason));
}

/** Findings as a summary keeps them: code and JSON Pointer, never values. */
export function summaryFindings(list) {
    return (Array.isArray(list) ? list : [])
        .map(({ code, path }) => ({ code: String(code), path: String(path ?? "") }));
}

/**
 * One design's summary entry (#1464).
 * @param {Object} entry
 * @param {string} entry.sourceUuid
 * @param {string|null} entry.uuid - The local design's UUID.
 * @param {string|null} entry.title
 * @param {string} entry.outcome - One of DESIGN_IMPORT_OUTCOMES.
 * @param {string[]} [entry.reasons]
 * @param {Array<object>} [entry.droppedTags]
 * @param {string|null} [entry.caseUuid]
 * @param {{ caseUuid: string, title: string, included: boolean }|null} [entry.missingCase]
 * @param {Array<object>} [entry.upgradeWarnings]
 * @param {Array<object>} [entry.completenessErrors]
 * @param {string[]} [entry.unregisteredServiceIds]
 * @param {Array<object>} [entry.documentErrors]
 */
export function designSummaryEntry({
    sourceUuid, uuid, title, outcome, reasons = [], droppedTags = [], caseUuid = null,
    missingCase = null, upgradeWarnings = [], completenessErrors = [],
    unregisteredServiceIds = [], documentErrors = [],
}) {
    const missing = missingCase
        ? {
            caseUuid: missingCase.caseUuid,
            title:    typeof missingCase.title === "string" ? missingCase.title : "",
            included: missingCase.included === true,
        }
        : null;
    return {
        sourceUuid,
        uuid:                   uuid ?? null,
        title:                  typeof title === "string" ? title : "",
        outcome,
        reasons:                orderDesignReasons(reasons),
        droppedTags:            droppedTagsOf(droppedTags),
        caseUuid:               caseUuid ?? null,
        missingCase:            missing,
        upgradeWarnings:        summaryFindings(upgradeWarnings),
        completenessErrors:     summaryFindings(completenessErrors),
        unregisteredServiceIds: [...unregisteredServiceIds],
        documentErrors:         summaryFindings(documentErrors),
    };
}

/**
 * The summary entry of a design the export left out (a v2 manifest result
 * with `exported: false`).
 * @param {{ designUuid: string, title: string|null, errors: Array<object> }} result
 */
export function leftOutDesignEntry(result) {
    return designSummaryEntry({
        sourceUuid:     result.designUuid,
        uuid:           null,
        title:          result.title,
        outcome:        DESIGN_IMPORT_OUTCOMES.LEFT_OUT,
        reasons:        [DESIGN_IMPORT_REASONS.NOT_EXPORTED],
        documentErrors: result.errors,
    });
}

// Each dropped tag once, in the order the items dropped them.
function uniqueDroppedTags(entries) {
    const seen = new Map();
    for (const entry of entries) {
        for (const tag of entry.droppedTags ?? []) {
            const key = JSON.stringify([tag.taxonomyCode, tag.categoryCode, tag.tagCode]);
            if (!seen.has(key)) {
                seen.set(key, { ...tag });
            }
        }
    }
    return [...seen.values()];
}

// Each unregistered AI service id once, in the order the designs list them.
function uniqueServiceIds(entries) {
    return [...new Set(entries.flatMap(entry => entry.unregisteredServiceIds ?? []))];
}

// The entries of each outcome, every outcome present.
function countByOutcome(entries, outcomes) {
    const counts = Object.fromEntries(Object.values(outcomes).map(outcome => [outcome, 0]));
    for (const entry of entries) {
        if (Object.hasOwn(counts, entry.outcome)) {
            counts[entry.outcome] += 1;
        }
    }
    return counts;
}

/**
 * The summary's entries counted by outcome (`outcomeCounts`).
 * @param {{ cases?: Array<object>, designs?: Array<object>,
 *   counts?: { activities?: number } }} summary
 * @returns {{ cases: Object<string, number>, designs: Object<string, number>,
 *   activities: Object<string, number> }}
 */
export function summaryOutcomeCounts({ cases = [], designs = [], counts = {} }) {
    return {
        cases:      countByOutcome(cases, CASE_IMPORT_OUTCOMES),
        designs:    countByOutcome(designs, DESIGN_IMPORT_OUTCOMES),
        activities: {
            [ACTIVITY_IMPORT_OUTCOMES.NOT_IMPORTED]: Number(counts.activities ?? 0),
        },
    };
}

/**
 * The summary of an import.
 * @param {Object} parts
 * @param {string} parts.format - The package's format.
 * @param {{ cases: number, designs: number, leftOutDesigns: number,
 *   activities: number }} parts.counts
 * @param {Array<object>} parts.cases - caseSummaryEntry() entries.
 * @param {Array<object>} [parts.designs] - designSummaryEntry() and
 *     leftOutDesignEntry() entries (#1464).
 * @returns {object}
 */
export function buildImportSummary({ format, counts, cases, designs }) {
    const summary = {
        schemaVersion: IMPORT_SUMMARY_SCHEMA_VERSION,
        format,
        counts:        {
            cases:          Number(counts?.cases ?? 0),
            designs:        Number(counts?.designs ?? 0),
            leftOutDesigns: Number(counts?.leftOutDesigns ?? 0),
            activities:     Number(counts?.activities ?? 0),
        },
        cases,
    };
    if (designs !== undefined) {
        summary.designs = designs;
    }
    summary.droppedTags = uniqueDroppedTags([...cases, ...(designs ?? [])]);
    if (designs !== undefined) {
        summary.unregisteredServiceIds = uniqueServiceIds(designs);
    }
    summary.outcomeCounts = summaryOutcomeCounts(summary);
    return summary;
}
