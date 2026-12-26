// A disposable database for the integration tests of a migration that cannot
// be replayed in the shared database, which is already past it (V57, V58).
// It is created on the server of ETHICAPP_INTEGRATION_DATABASE_URL, receives
// the versioned migrations as Flyway would (each file in a transaction, in
// version order) and is dropped by close(), also after a failed check.

import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { URL } from "node:url";
import pg from "pg";

const MIGRATIONS_URL = new URL("../../../../database/migrations/", import.meta.url);

// The versioned migrations, in version order (V1, V2, ..., V10, ...).
export async function migrationFiles() {
    const names = (await readdir(MIGRATIONS_URL))
        .map(name => ({ name, match: /^V(\d+)__.+\.sql$/u.exec(name) }))
        .filter(({ match }) => match)
        .map(({ name, match }) => ({ name, version: Number(match[1]) }));
    return names.sort((left, right) => left.version - right.version);
}

/**
 * Creates the database, or tells why it cannot.
 *
 * @param {string|undefined} databaseUrl - ETHICAPP_INTEGRATION_DATABASE_URL.
 * @param {string} prefix - The start of the database name, [a-z0-9_].
 * @returns {Promise<{ skipReason: string|false, client: pg.Client|null, url: string|null,
 *     migrateTo: (version: number) => Promise<void>, close: () => Promise<void> }>}
 *     `url` is the database's connection string, for a pool of its own,
 *     which must be ended before close(). migrateTo() applies every
 *     migration above the last one applied, up to `version`, and fails when
 *     that version does not exist.
 */
export async function openMigrationDatabase(databaseUrl, prefix) {
    let admin = null;
    let client = null;
    let databaseName = null;
    let applied = 0;

    const close = async () => {
        await client?.end();
        if (databaseName) {
            await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE);`);
        }
        await admin?.end();
    };

    if (!databaseUrl) {
        return {
            skipReason: "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.",
            client:     null,
            url:        null,
            migrateTo:  async () => {},
            close,
        };
    }

    admin = new pg.Client({ connectionString: databaseUrl });
    await admin.connect();
    const { rows: [role] } = await admin.query(
        "SELECT rolcreatedb OR rolsuper AS allowed FROM pg_roles WHERE rolname = current_user;");
    if (!role?.allowed) {
        return {
            skipReason: `The integration role may not create databases; the ${prefix} test is skipped.`,
            client:     null,
            url:        null,
            migrateTo:  async () => {},
            close,
        };
    }

    databaseName = `${prefix}_${randomBytes(6).toString("hex")}`;
    await admin.query(`CREATE DATABASE ${databaseName};`);
    const url = new URL(databaseUrl);
    url.pathname = `/${databaseName}`;
    client = new pg.Client({ connectionString: url.toString() });
    await client.connect();

    const files = await migrationFiles();

    const applyMigration = async name => {
        const sql = await readFile(new URL(name, MIGRATIONS_URL), "utf8");
        await client.query("BEGIN");
        try {
            await client.query(sql);
            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw new Error(`${name} failed: ${error.message}`, { cause: error });
        }
    };

    const migrateTo = async version => {
        if (!files.some(file => file.version === version)) {
            throw new Error(`V${version} does not exist`);
        }
        for (const { name, version: fileVersion } of files) {
            if (fileVersion > applied && fileVersion <= version) {
                await applyMigration(name);
            }
        }
        applied = version;
    };

    return { skipReason: false, client, url: url.toString(), migrateTo, close };
}
