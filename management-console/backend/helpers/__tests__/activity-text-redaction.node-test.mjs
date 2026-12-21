import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
    REDACT_CHAT_MESSAGES_SQL,
    REDACT_RESPONSE_BODIES_SQL,
    RESPONSE_TEXT_FIELDS,
    redactActivityTexts,
} from "../activity-text-redaction.js";

// The response schemas of the item types (canonical-schemas/items/, #1370).
// The console image is built from management-console/ only, so the guards
// that read them are skipped where the repository is not available (the
// Docker test stage).
const ITEMS_URL = new URL("../../../../canonical-schemas/items/", import.meta.url);
const SKIP_CANONICAL = existsSync(ITEMS_URL) ? false : "the repository is not available";
const RESPONSE_SCHEMA_FILE = /^response-v([1-9][0-9]*)\.schema\.json$/;

// Every response schema in canonical-schemas/items/, by schema id
// (`<type>-response/v<n>`).
function canonicalResponseSchemas() {
    const schemas = new Map();
    for (const entry of readdirSync(ITEMS_URL, { withFileTypes: true })) {
        if (!entry.isDirectory()) {
            continue;
        }
        const typeUrl = new URL(`${entry.name}/`, ITEMS_URL);
        for (const file of readdirSync(typeUrl)) {
            const match = RESPONSE_SCHEMA_FILE.exec(file);
            if (match) {
                schemas.set(
                    `${entry.name}-response/v${match[1]}`,
                    JSON.parse(readFileSync(new URL(file, typeUrl), "utf8"))
                );
            }
        }
    }
    return schemas;
}

function typesOf(schema) {
    return Array.isArray(schema?.type) ? schema.type : [schema?.type];
}

// A string a participant writes: neither a fixed value nor an identifier
// or a formatted value.
function isFreeText(schema) {
    return typesOf(schema).includes("string")
        && schema.enum === undefined
        && schema.const === undefined
        && schema.format === undefined
        && schema.pattern === undefined;
}

// The paths of a schema's free-text strings, as arrays of property names
// ("[]" for an array's items), and the keywords the walk does not follow.
function freeTextPaths(schema, path = [], found = { paths: [], unfollowed: [] }) {
    for (const keyword of ["$ref", "oneOf", "anyOf", "allOf", "patternProperties", "additionalItems"]) {
        if (schema?.[keyword] !== undefined) {
            found.unfollowed.push([...path, keyword].join("."));
        }
    }
    if (isFreeText(schema) && path.length > 0) {
        found.paths.push(path);
    }
    for (const [name, property] of Object.entries(schema?.properties ?? {})) {
        freeTextPaths(property, [...path, name], found);
    }
    if (schema?.items) {
        freeTextPaths(schema.items, [...path, "[]"], found);
    }
    return found;
}

describe("the free-text fields of response bodies", () => {
    it("are listed by response schema id, as frozen lists of property names", () => {
        assert.ok(Object.isFrozen(RESPONSE_TEXT_FIELDS));
        for (const [schemaId, fields] of Object.entries(RESPONSE_TEXT_FIELDS)) {
            assert.match(schemaId, /^[a-z][a-z0-9]*(-[a-z0-9]+)*-response\/v[1-9][0-9]*$/);
            assert.ok(Object.isFrozen(fields), schemaId);
            assert.ok(fields.length > 0, schemaId);
            for (const field of fields) {
                assert.match(field, /^[A-Za-z_][A-Za-z0-9_]*$/, schemaId);
            }
        }
    });

    it("name every response schema of canonical-schemas/items/ and no other", { skip: SKIP_CANONICAL }, () => {
        const schemas = canonicalResponseSchemas();
        assert.ok(schemas.has("semantic-differential-response/v1"));
        assert.deepEqual(
            Object.keys(RESPONSE_TEXT_FIELDS).sort(),
            [...schemas.keys()].sort(),
            "List each response schema of canonical-schemas/items/ in RESPONSE_TEXT_FIELDS "
                + "(management-console/backend/helpers/activity-text-redaction.js)"
        );
    });

    it("are the free-text strings of each canonical response schema, all at the top level", {
        skip: SKIP_CANONICAL,
    }, () => {
        for (const [schemaId, schema] of canonicalResponseSchemas()) {
            const { paths, unfollowed } = freeTextPaths(schema);
            assert.deepEqual(unfollowed, [], `${schemaId}: review its strings by hand and extend this test`);
            const nested = paths.filter(path => path.length > 1).map(path => path.join("."));
            assert.deepEqual(nested, [], `${schemaId}: the redaction replaces top-level fields only`);
            assert.deepEqual(
                [...(RESPONSE_TEXT_FIELDS[schemaId] ?? [])].sort(),
                paths.map(([name]) => name).sort(),
                `${schemaId}: its free-text fields in RESPONSE_TEXT_FIELDS`
            );
        }
    });

    it("keep semantic differential's value and replace its justification", () => {
        assert.deepEqual(RESPONSE_TEXT_FIELDS["semantic-differential-response/v1"], ["justification"]);
    });
});

describe("redactActivityTexts", () => {
    it("replaces the account's response text and messages and returns the rows changed", async () => {
        const calls = [];
        const client = {
            async query(sql, params) {
                calls.push({ sql: sql.replace(/\s+/g, " ").trim(), params });
                return { rowCount: calls.length === 1 ? 4 : 0, rows: [] };
            },
        };

        assert.deepEqual(await redactActivityTexts(client, 31, "******"), {
            responseBodies:      4,
            chatMessageContents: 0,
        });
        assert.deepEqual(calls.map(call => call.params), [
            ["******", 31, JSON.stringify(RESPONSE_TEXT_FIELDS)],
            ["******", 31],
        ]);
    });

    it("writes only the listed schemas' responses whose body changes, and only their listed strings", () => {
        const sql = REDACT_RESPONSE_BODIES_SQL.replace(/\s+/g, " ");
        assert.match(sql, /SELECT response\.id, response\.body \|\| coalesce\(/);
        assert.match(sql, /FROM jsonb_array_elements_text\(\$3::jsonb -> response\.response_schema\)/);
        assert.match(sql, /WHERE jsonb_typeof\(response\.body -> field\.name\) = 'string'/);
        assert.match(sql, /WHERE response\.user_id = \$2 AND \$3::jsonb \? response\.response_schema FOR UPDATE/);
        assert.match(sql, /AND response\.body IS DISTINCT FROM redacted\.body/);
        assert.doesNotMatch(sql, /redact_jsonb_strings/);
    });

    it("stores the placeholder of a message as plain text", () => {
        assert.match(REDACT_CHAT_MESSAGES_SQL.replace(/\s+/g, " "),
            /SET content = \$1, content_type = 'text\/plain' WHERE user_id = \$2/);
    });
});
