// An in-memory design store for the cutover script's tests: the store
// interface of run-design-upgrade.js over a map of stored documents, kept as
// JSON text as PostgreSQL returns them.

export function createFakeDesignStore(designs, { beforeWrite = async () => {} } = {}) {
    const rows = new Map();
    for (const { id, document, creatorId = 100 + id } of designs) {
        rows.set(id, {
            uuid: `00000000-0000-4000-a000-${String(id).padStart(12, "0")}`,
            creatorId,
            text: JSON.stringify(document),
        });
    }
    const calls = { reads: [], writes: [] };

    return {
        calls,
        documentText(id) {
            return rows.get(id)?.text;
        },
        document(id) {
            return JSON.parse(rows.get(id).text);
        },
        // A teacher saving the design, outside the script.
        save(id, document) {
            rows.get(id).text = JSON.stringify(document);
        },
        async readBatch({ afterId, limit }) {
            calls.reads.push({ afterId, limit });
            return [...rows.entries()]
                .filter(([id]) => id > afterId)
                .sort(([a], [b]) => a - b)
                .slice(0, limit)
                .map(([id, row]) => ({
                    id,
                    uuid:      row.uuid,
                    creatorId: row.creatorId,
                    document:  JSON.parse(row.text),
                    version:   row.text,
                }));
        },
        async writeBatch(batch) {
            calls.writes.push(batch.map(({ id }) => id));
            await beforeWrite(batch);
            const writtenIds = [];
            for (const { id, version, document } of batch) {
                const row = rows.get(id);
                if (row && row.text === version) {
                    row.text = JSON.stringify(document);
                    writtenIds.push(id);
                }
            }
            return { writtenIds };
        },
    };
}
