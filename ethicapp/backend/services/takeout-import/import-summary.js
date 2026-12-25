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
 *     droppedTags: [{ taxonomyCode, categoryCode, tagCode, reason }],
 *   }
 *
 * - `counts` are the package's: the cases and designs the import processes,
 *   the designs the export left out, and the activity documents, which an
 *   import never imports (roadmap #1294 decision 10).
 * - `cases` follows the package's order. A case's `droppedTags` are the tags
 *   the target installation lacks or does not allow on cases;
 *   the top-level `droppedTags` lists each dropped tag once, whatever item
 *   dropped it, for a compact listing.
 * - An import run again after its lease ended records the same summary as
 *   an uninterrupted run: it reuses each item's stored entry
 *   (import-checkpoints.js).
 * - Outcomes, reasons and tag reasons are stable kebab-case codes for the
 *   UI to translate, never messages. The only text a summary holds is the
 *   titles and the tag codes of the teacher's own package (V62, note 5).
 * - The designs step (#1464) adds `designs`, entries of the same shape as
 *   `cases` (`sourceUuid`, `uuid`, `title`, `outcome`, `reasons`,
 *   `droppedTags`) with outcomes and reasons of its own, and the designs the
 *   package left out. Until then the key is absent: designs are not
 *   imported yet.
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
    // The tag exists but is inactive or not usable for cases.
    NOT_USABLE: "tag-not-usable",
});

/** A case's reasons, without duplicates, in REASON_ORDER. */
export function orderReasons(reasons) {
    const present = new Set(reasons);
    return REASON_ORDER.filter(reason => present.has(reason));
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
        droppedTags: droppedTags.map(tag => ({
            taxonomyCode: tag.taxonomyCode,
            categoryCode: tag.categoryCode,
            tagCode:      tag.tagCode,
            reason:       tag.reason,
        })),
    };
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

/**
 * The summary of an import.
 * @param {Object} parts
 * @param {string} parts.format - The package's format.
 * @param {{ cases: number, designs: number, leftOutDesigns: number,
 *   activities: number }} parts.counts
 * @param {Array<object>} parts.cases - caseSummaryEntry() entries.
 * @param {Array<object>} [parts.designs] - The designs step's entries (#1464).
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
    return summary;
}
