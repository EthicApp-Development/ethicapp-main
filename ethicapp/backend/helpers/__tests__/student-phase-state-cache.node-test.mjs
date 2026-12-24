// The cached parts of a student's full state that a phase start changes
// (#1176): the descriptor and the phase list are dropped together, and the
// groups are cached per list of phases.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { studentActivityDescriptorCacheKey } from "../student-activity-descriptor.js";
import {
    invalidatePhaseContentCachesWith,
    invalidatePhaseStartCachesWith,
    studentActivityGroupsCacheKey,
    studentActivityPhasesCacheKey,
    studentPhaseContentCachePatterns,
    studentPhaseKeyedContentCachePatterns,
    studentPhaseTasksCacheKey,
} from "../student-phase-state-cache.js";

function fakeRedis(keys) {
    const store = new Set(keys);
    const calls = [];
    return {
        store,
        calls,
        async del(...deleted) {
            calls.push(deleted);
            deleted.forEach(key => store.delete(key));
        },
    };
}

describe("student phase state cache (#1176)", () => {
    it("drops the descriptor and the phase list of the session in one call", async () => {
        const other = studentActivityPhasesCacheKey(8);
        const redis = fakeRedis([
            studentActivityDescriptorCacheKey(7),
            studentActivityPhasesCacheKey(7),
            other,
        ]);

        await invalidatePhaseStartCachesWith(redis, "7");

        assert.deepEqual(redis.calls, [["descriptor:7:v2", "session:7:phases:v2"]]);
        assert.deepEqual([...redis.store], [other], "another session keeps its cache");
    });

    it("keys a student's groups by the listed phases, so a new phase is read anew", () => {
        const before = studentActivityGroupsCacheKey(7, 42, [1]);
        const after = studentActivityGroupsCacheKey(7, 42, [1, 2]);

        assert.equal(before, "session:7:user:42:groups:1");
        assert.equal(after, "session:7:user:42:groups:1,2");
        assert.notEqual(before, after);
        assert.equal(studentActivityGroupsCacheKey("7", "42", ["2", 1]), after,
            "the order and the type of the numbers do not matter");
        assert.notEqual(studentActivityGroupsCacheKey(7, 43, [1, 2]), after);
    });
});

// A Redis client with ioredis's `keyPrefix`: del and unlink take keys without
// the prefix and add it; scan matches the pattern as given against the
// stored, prefixed keys and returns them prefixed, `count` keys a page.
function prefixedRedis(keys, prefix = "ethicapp") {
    const store = new Set(keys.map(key => `${prefix}${key}`));
    const calls = [];
    const snapshots = new Map();
    // Redis glob: `*`, `?` and a backslash that makes the next character
    // literal.
    const toRegExp = (pattern) => {
        let source = "";
        for (let index = 0; index < pattern.length; index += 1) {
            const character = pattern[index];
            if (character === "\\") {
                index += 1;
                source += RegExp.escape(pattern[index]);
            } else if (character === "*") {
                source += ".*";
            } else if (character === "?") {
                source += ".";
            } else {
                source += RegExp.escape(character);
            }
        }
        return new RegExp(`^${source}$`, "u");
    };
    return {
        store,
        calls,
        options: { keyPrefix: prefix },
        async del(...deleted) {
            calls.push(["del", ...deleted]);
            deleted.forEach(key => store.delete(`${prefix}${key}`));
        },
        async unlink(...deleted) {
            calls.push(["unlink", ...deleted]);
            deleted.forEach(key => store.delete(`${prefix}${key}`));
        },
        async scan(cursor, match, pattern, countWord, count) {
            calls.push(["scan", cursor, pattern]);
            assert.equal(match, "MATCH");
            assert.equal(countWord, "COUNT");
            // Like Redis, a key present for the whole iteration is returned
            // even when earlier pages were removed meanwhile.
            if (cursor === "0") {
                snapshots.set(pattern, [...store].filter(key => toRegExp(pattern).test(key)).sort());
            }
            const matching = snapshots.get(pattern);
            const start = Number(cursor);
            const page = matching.slice(start, start + count);
            const next = start + count >= matching.length ? "0" : String(start + count);
            return [next, page];
        },
    };
}

describe("student phase content cache (#1417)", () => {
    const sessionKeys = [
        studentActivityDescriptorCacheKey(7),
        studentActivityPhasesCacheKey(7),
        "tasks:7:phases:1:v3",
        "tasks:7:phases:1,2:v3",
        "responses:7:42:1,2:v3",
        "responses:7:43:1,2:v3",
        "session:7:user:42:peer_responses:v3",
        studentPhaseTasksCacheKey(70),
        "phase:70:group:5:previous_group_responses:v3:1",
        "phase:70:group:6:previous_group_responses:v3:1,2",
    ];
    const kept = [
        studentActivityGroupsCacheKey(7, 42, [1, 2]),
        "tasks:77:phases:1:v3",
        "responses:77:42:1:v3",
        "session:77:user:42:peer_responses:v3",
        studentActivityDescriptorCacheKey(8),
        studentPhaseTasksCacheKey(71),
        "phase:71:group:5:previous_group_responses:v3:1",
        "phase:700:group:5:previous_group_responses:v3:1",
    ];

    it("drops every cached part of the session that holds items or responses", async () => {
        const redis = prefixedRedis([...sessionKeys, ...kept]);

        const found = await invalidatePhaseContentCachesWith(redis, "7",
            { phaseIds: [70], scanCount: 2 });

        assert.equal(found, 7);
        assert.deepEqual([...redis.store].sort(), kept.map(key => `ethicapp${key}`).sort(),
            "groups, other sessions and other phases keep their cache");
        assert.deepEqual(redis.calls[0],
            ["del", "descriptor:7:v2", "session:7:phases:v2", "phase:70:tasks:v3"]);
        const unlinked = redis.calls.filter(call => call[0] === "unlink").flatMap(call => call.slice(1));
        assert.ok(unlinked.every(key => !key.startsWith("ethicapp")),
            "UNLINK gets the keys without the client's prefix, which it adds");
        const patterns = new Set(redis.calls.filter(call => call[0] === "scan").map(call => call[2]));
        assert.deepEqual([...patterns], [
            ...studentPhaseContentCachePatterns(7),
            ...studentPhaseKeyedContentCachePatterns(70),
        ].map(pattern => `ethicapp${pattern}`));
        assert.deepEqual(studentPhaseKeyedContentCachePatterns("70"),
            ["phase:70:group:*:previous_group_responses:*"]);
    });

    it("drops the previous group responses of every phase it is given", async () => {
        const redis = prefixedRedis([
            "phase:70:group:5:previous_group_responses:v3:1",
            "phase:71:group:5:previous_group_responses:v3:1,2",
            "phase:72:group:5:previous_group_responses:v3:1,2,3",
        ]);

        assert.equal(await invalidatePhaseContentCachesWith(redis, 7, { phaseIds: [70, 71] }), 2);
        assert.deepEqual([...redis.store],
            ["ethicappphase:72:group:5:previous_group_responses:v3:1,2,3"]);
    });

    it("pages through SCAN until the cursor comes back to 0", async () => {
        const many = Array.from({ length: 5 }, (_, index) => `responses:7:${index}:1:v3`);
        const redis = prefixedRedis(many);

        assert.equal(await invalidatePhaseContentCachesWith(redis, 7, { scanCount: 2 }), 5);
        assert.equal(redis.store.size, 0);
        assert.ok(redis.calls.filter(call => call[0] === "unlink").length >= 3);
    });

    it("works with a client without a key prefix, and escapes a prefix's pattern characters",
        async () => {
            const plain = prefixedRedis(["tasks:7:phases:1:v3"], "");
            plain.options = {};
            await invalidatePhaseContentCachesWith(plain, 7);
            assert.equal(plain.store.size, 0);

            const odd = prefixedRedis(["tasks:7:phases:1:v3"], "app*");
            await invalidatePhaseContentCachesWith(odd, 7);
            assert.ok(odd.calls.some(call => call[0] === "scan"
                && call[2] === "app\\*tasks:7:phases:*"));
            assert.equal(odd.store.size, 0);
        });
});
