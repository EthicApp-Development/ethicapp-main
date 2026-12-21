import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { afterEach, describe, it } from "node:test";

import { isKey, newKey } from "../../../../common/modules/item-keys.js";

const ITEM_KEYS_PATH = fileURLToPath(
    new URL("../../../../common/modules/item-keys.js", import.meta.url),
);
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function assertDistinctKeys(generate, count = 200) {
    const keys = Array.from({ length: count }, generate);
    for (const key of keys) {
        assert.match(key, UUID_V4);
    }
    assert.equal(new Set(keys).size, count);
}

describe("item keys (#1323)", () => {
    const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");

    afterEach(() => {
        Object.defineProperty(globalThis, "crypto", originalCrypto);
    });

    function replaceCrypto(value) {
        Object.defineProperty(globalThis, "crypto", { value, configurable: true });
    }

    it("generates distinct lowercase UUIDs v4 in Node", () => {
        assertDistinctKeys(newKey);
    });

    it("falls back to getRandomValues where randomUUID is missing", () => {
        replaceCrypto({ getRandomValues: array => webcrypto.getRandomValues(array) });
        assertDistinctKeys(newKey);
    });

    it("sets the version and variant bits whatever the random bytes", () => {
        replaceCrypto({ getRandomValues: array => array.fill(0xff) });
        assert.equal(newKey(), "ffffffff-ffff-4fff-bfff-ffffffffffff");
        replaceCrypto({ getRandomValues: array => array.fill(0) });
        assert.equal(newKey(), "00000000-0000-4000-8000-000000000000");
    });

    it("fails clearly without a Web Crypto API", () => {
        replaceCrypto(undefined);
        assert.throws(newKey, /no Web Crypto API/);
    });

    it("accepts only lowercase UUIDs v4 as keys", () => {
        assert.equal(isKey("0b8f3c52-4a1e-4c6b-9d2a-7e5f1a3b9c0d"), true);
        assert.equal(isKey(newKey()), true);
        for (const value of [
            "0B8F3C52-4A1E-4C6B-9D2A-7E5F1A3B9C0D", // uppercase
            "0b8f3c52-4a1e-1c6b-9d2a-7e5f1a3b9c0d", // version 1
            "0b8f3c52-4a1e-4c6b-cd2a-7e5f1a3b9c0d", // variant outside RFC 4122
            "0b8f3c524a1e4c6b9d2a7e5f1a3b9c0d", // no hyphens
            "{0b8f3c52-4a1e-4c6b-9d2a-7e5f1a3b9c0d}",
            " 0b8f3c52-4a1e-4c6b-9d2a-7e5f1a3b9c0d",
            "00000000-0000-0000-0000-000000000000",
            "p1-q1",
            "",
            null,
            undefined,
            42,
            {},
        ]) {
            assert.equal(isKey(value), false, JSON.stringify(value));
        }
    });
});

// The editor imports item-keys.js into the teacher bundle, which esbuild
// builds for the browser (ethicapp/scripts/build-frontend-assets.sh). esbuild
// is a dependency of ethicapp/frontend, not of the backend, so this check runs
// where the frontend's dependencies are installed and is skipped in the image's
// backend test stage.
function loadEsbuild() {
    try {
        const frontendRequire = createRequire(
            new URL("../../../../frontend/package.json", import.meta.url),
        );
        return frontendRequire("esbuild");
    } catch {
        return null;
    }
}

describe("item keys in a browser bundle (#1323)", () => {
    const esbuild = loadEsbuild();
    const skip = esbuild ? false : "esbuild is not installed in ethicapp/frontend";

    async function bundle() {
        const result = await esbuild.build({
            entryPoints: [ITEM_KEYS_PATH],
            bundle:      true,
            platform:    "browser",
            format:      "iife",
            globalName:  "itemKeys",
            write:       false,
            logLevel:    "silent",
        });
        return result.outputFiles[0].text;
    }

    // A context with only the given globals: no require, process or Buffer.
    function runBundle(code, globals) {
        return vm.runInNewContext(`${code}\nitemKeys;`, { ...globals });
    }

    it("bundles for the browser and generates keys with crypto.randomUUID", { skip }, async () => {
        const code = await bundle();
        assert.doesNotMatch(code, /\brequire\(|\bprocess\.|\bBuffer\b/);
        const { newKey: bundledNewKey, isKey: bundledIsKey } = runBundle(code, {
            crypto: { randomUUID: () => webcrypto.randomUUID() },
        });
        assertDistinctKeys(bundledNewKey);
        assert.equal(bundledIsKey(bundledNewKey()), true);
    });

    it("generates keys outside a secure context, with only getRandomValues", { skip }, async () => {
        const code = await bundle();
        const { newKey: bundledNewKey } = runBundle(code, {
            crypto: { getRandomValues: array => webcrypto.getRandomValues(array) },
        });
        assertDistinctKeys(bundledNewKey);
    });
});
