// An in-memory design store for the cutover script's tests: the store
// interface of run-design-upgrade.js over a map of stored designs, their
// documents kept as JSON text as PostgreSQL returns them, with the columns
// the cutover writes (completeness, V54; author_name, V55) and the claim
// typology of each design.
/* global structuredClone */

export function createFakeDesignStore(designs, { beforeWrite = async () => {} } = {}) {
    const rows = new Map();
    const typologies = new Map();
    for (const {
        id,
        document,
        creatorId = 100 + id,
        caseId = null,
        complete = null,
        completenessErrors = complete === null ? null : [],
        authorName = null,
        creatorAnonymized = false,
        typology = null,
    } of designs) {
        rows.set(id, {
            uuid: `00000000-0000-4000-a000-${String(id).padStart(12, "0")}`,
            creatorId,
            caseId,
            complete,
            completenessErrors,
            authorName,
            creatorAnonymized,
            text: JSON.stringify(document),
        });
        if (typology !== null) {
            typologies.set(id, {
                status:    typology.status ?? "ready",
                inputHash: typology.inputHash ?? null,
                text:      JSON.stringify(typology.document),
            });
        }
    }
    const calls = { reads: [], typologyReads: [], writes: [] };

    return {
        calls,
        documentText(id) {
            return rows.get(id)?.text;
        },
        document(id) {
            return JSON.parse(rows.get(id).text);
        },
        row(id) {
            const { text, ...row } = rows.get(id);
            return { ...row, document: JSON.parse(text) };
        },
        typology(id) {
            const typology = typologies.get(id);
            return typology && {
                status:    typology.status,
                inputHash: typology.inputHash,
                document:  JSON.parse(typology.text),
            };
        },
        // A teacher saving the design, outside the script.
        save(id, document) {
            rows.get(id).text = JSON.stringify(document);
        },
        // A generation storing its result, outside the script.
        storeTypology(id, { document, inputHash, status = "ready" }) {
            typologies.set(id, { status, inputHash, text: JSON.stringify(document) });
        },
        async readBatch({ afterId, limit }) {
            calls.reads.push({ afterId, limit });
            return [...rows.entries()]
                .filter(([id]) => id > afterId)
                .sort(([a], [b]) => a - b)
                .slice(0, limit)
                .map(([id, row]) => ({
                    id,
                    uuid:              row.uuid,
                    creatorId:         row.creatorId,
                    document:          JSON.parse(row.text),
                    version:           row.text,
                    caseId:            row.caseId,
                    complete:          row.complete,
                    authorNameMissing: row.authorName === null,
                    creatorAnonymized: row.creatorAnonymized,
                }));
        },
        async readClaimTypologies(designIds) {
            calls.typologyReads.push([...designIds]);
            return designIds
                .filter(id => typologies.has(id))
                .map(id => {
                    const typology = typologies.get(id);
                    return {
                        designId:  id,
                        status:    typology.status,
                        errorCode: null,
                        document:  JSON.parse(typology.text),
                        version:   typology.text,
                        inputHash: typology.inputHash,
                    };
                });
        },
        // As pg-design-store.js's statements: each row only while it is the
        // one read, with V54's check on the two completeness columns.
        async writeBatch(batch) {
            calls.writes.push(batch.map(({ id }) => id));
            await beforeWrite(batch);
            const writtenIds = [];
            const typologyWrittenIds = [];
            for (const write of batch) {
                const row = rows.get(write.id);
                if (!row || row.text !== write.version) {
                    continue;
                }
                const { complete, completenessErrors } = write.completeness;
                if (complete !== (completenessErrors.length === 0)) {
                    throw new Error("designs_completeness_check");
                }
                if (write.document === undefined) {
                    if (row.complete !== null) {
                        continue;
                    }
                } else {
                    row.text = JSON.stringify(write.document);
                    if (row.authorName === null && row.creatorAnonymized) {
                        row.authorName = write.authorName ?? null;
                    }
                }
                row.complete = complete;
                row.completenessErrors = structuredClone(completenessErrors);
                writtenIds.push(write.id);

                const typology = typologies.get(write.id);
                if (write.typology && typology
                    && typology.text === write.typology.version
                    && typology.inputHash === write.typology.inputHashBefore
                    && typology.status === write.typology.status) {
                    typology.text = JSON.stringify(write.typology.document);
                    typology.inputHash = write.typology.inputHash;
                    typologyWrittenIds.push(write.id);
                }
            }
            return { writtenIds, typologyWrittenIds };
        },
    };
}
