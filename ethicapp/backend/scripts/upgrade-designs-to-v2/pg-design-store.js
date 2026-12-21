// The PostgreSQL store of the cutover script (epic #1321, sub-issue #1327):
// reads `designs` in id order, in batches, and writes a batch of converted
// documents in one transaction.
//
// A design's `version` is its document as text, exactly as read. The write
// replaces the document only while the stored one is still equal to it, so a
// design saved between the read and the write is left as its author saved it
// and reported as changed; a design deleted in between is reported the same
// way.

export const READ_DESIGNS_SQL = `
    SELECT id, design_uuid::text AS uuid, creator, design::text AS design_text
    FROM designs
    WHERE id > $1
    ORDER BY id
    LIMIT $2
`;

export const WRITE_DESIGN_SQL = `
    UPDATE designs
    SET design = $2::jsonb
    WHERE id = $1 AND design = $3::jsonb
`;

/**
 * @param {{ query: Function, connect: Function }} pool A pg Pool.
 * @returns {import("./run-design-upgrade.js").DesignStore}
 */
export function createPgDesignStore(pool) {
    return {
        async readBatch({ afterId, limit }) {
            const { rows } = await pool.query(READ_DESIGNS_SQL, [afterId, limit]);
            return rows.map(row => ({
                id:        row.id,
                uuid:      row.uuid,
                creatorId: row.creator,
                document:  row.design_text === null ? null : JSON.parse(row.design_text),
                version:   row.design_text,
            }));
        },

        async writeBatch(designs) {
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                const writtenIds = [];
                for (const { id, version, document } of designs) {
                    const result = await client.query(WRITE_DESIGN_SQL, [
                        id,
                        JSON.stringify(document),
                        version,
                    ]);
                    if (result.rowCount === 1) {
                        writtenIds.push(id);
                    }
                }
                await client.query("COMMIT");
                return { writtenIds };
            } catch (error) {
                await client.query("ROLLBACK").catch(() => {});
                throw error;
            } finally {
                client.release();
            }
        },
    };
}
