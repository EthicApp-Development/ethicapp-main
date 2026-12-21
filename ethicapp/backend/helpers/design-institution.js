// A design document's `metainfo.institution` comes from the installation's
// name, `institution.name` (V9), which administrators edit in the management
// console (#1341). canonical-schemas/ethicapp-v1.schema.json requires a
// non-empty `institution`, and the teacher interface has no source for it, so
// the takeout package fills it for v1 designs stored without one. POST /designs
// filled it too until saves required ethicapp-design/v2 documents (#1325),
// which hold no `metainfo`.
// A non-empty value is kept as it is: an imported copy keeps its source's
// institution, which names the design's origin. When the installation has no
// name, nothing is filled and the document stays as it is.

export const INSTALLATION_NAME_SQL = `
    SELECT name
    FROM institution
    WHERE id = 1
`;

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasText(value) {
    return typeof value === "string" && value.trim() !== "";
}

/**
 * The installation's name, or "" when it has none.
 * @param {(sql: string, params: unknown[]) => Promise<object[]>} dbQuery
 * @returns {Promise<string>}
 */
export async function readInstallationName(dbQuery) {
    const rows = await dbQuery(INSTALLATION_NAME_SQL, []);
    const name = rows?.[0]?.name;
    return hasText(name) ? name.trim() : "";
}

/**
 * The design document with `metainfo.institution` set to the installation's
 * name when it has no non-empty institution and the installation has a name.
 * Otherwise, and for a document or `metainfo` that is not an object, the
 * document itself. It never changes `document`.
 * @param {unknown} document
 * @param {string} installationName
 * @returns {unknown}
 */
export function withInstallationInstitution(document, installationName) {
    if (!hasText(installationName)
        || !isPlainObject(document)
        || !isPlainObject(document.metainfo)
        || hasText(document.metainfo.institution)) {
        return document;
    }
    return {
        ...document,
        metainfo: { ...document.metainfo, institution: installationName.trim() },
    };
}
