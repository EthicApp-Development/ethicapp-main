// The cached parts of a student's full state that a phase start changes
// (#1176): the descriptor and the phase list are dropped together, and the
// groups are cached per list of phases. The parts that hold item instances
// or responses are keyed by the session's content generation, which a phase
// restart or a correction replaces (#1430).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { studentActivityDescriptorCacheKey } from "../student-activity-descriptor.js";
import {
    STUDENT_PHASE_CONTENT_GENERATION_TTL_SECONDS,
    STUDENT_PHASE_CONTENT_TTL_SECONDS,
    invalidatePhaseContentCachesWith,
    invalidatePhaseStartCachesWith,
    readPhaseContentGenerationWith,
    studentActivityGroupsCacheKey,
    studentActivityPeerResponsesCacheKey,
    studentActivityPhasesCacheKey,
    studentActivityResponsesCacheKey,
    studentActivityTasksCacheKey,
    studentPhaseContentGenerationKey,
    studentPhaseTasksCacheKey,
    studentPreviousGroupResponsesCacheKey,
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

// A Redis client with ioredis's `keyPrefix`: get, set and del take keys
// without the prefix and add it; set honours EX (kept, not enforced) and NX.
function prefixedRedis(entries = [], prefix = "ethicapp") {
    const store = new Map(entries.map(([key, value]) => [`${prefix}${key}`, value]));
    const ttls = new Map();
    const calls = [];
    return {
        store,
        ttls,
        calls,
        options: { keyPrefix: prefix },
        async get(key) {
            calls.push(["get", key]);
            return store.get(`${prefix}${key}`) ?? null;
        },
        async set(key, value, ...options) {
            calls.push(["set", key, ...options]);
            if (options.includes("NX") && store.has(`${prefix}${key}`)) {
                return null;
            }
            store.set(`${prefix}${key}`, value);
            const ex = options.indexOf("EX");
            ttls.set(`${prefix}${key}`, ex === -1 ? null : options[ex + 1]);
            return "OK";
        },
        async del(...deleted) {
            calls.push(["del", ...deleted]);
            deleted.forEach(key => store.delete(`${prefix}${key}`));
        },
    };
}

describe("student phase content generation (#1430, wave 4 contract 22)", () => {
    it("stores a generation with its TTL on first read, and reads it back", async () => {
        const redis = prefixedRedis();

        const generation = await readPhaseContentGenerationWith(redis, "7");

        assert.equal(typeof generation, "string");
        assert.ok(generation.length >= 8);
        assert.equal(await readPhaseContentGenerationWith(redis, 7), generation);
        const key = `ethicapp${studentPhaseContentGenerationKey(7)}`;
        assert.equal(key, "ethicappsession:7:content_generation");
        assert.equal(redis.store.get(key), generation);
        assert.equal(redis.ttls.get(key), STUDENT_PHASE_CONTENT_GENERATION_TTL_SECONDS);
        assert.ok(redis.calls.some(call => call[0] === "set" && call.includes("NX")),
            "a first read never replaces a generation another request stored");
    });

    it("keeps the generation longer than any entry keyed by it", () => {
        assert.ok(STUDENT_PHASE_CONTENT_GENERATION_TTL_SECONDS
            >= STUDENT_PHASE_CONTENT_TTL_SECONDS);
    });

    it("takes the generation another request stored first", async () => {
        const redis = prefixedRedis();
        const original = redis.get.bind(redis);
        let first = true;
        // The first GET misses; meanwhile another request stores one.
        redis.get = async (key) => {
            if (first) {
                first = false;
                await redis.set(key, "theirs", "EX", 60);
                return null;
            }
            return original(key);
        };

        assert.equal(await readPhaseContentGenerationWith(redis, 7), "theirs");
    });

    it("replaces the generation with a new one, with its TTL, and drops the descriptor and "
        + "the phase list", async () => {
        const redis = prefixedRedis([
            [studentActivityDescriptorCacheKey(7), "{}"],
            [studentActivityPhasesCacheKey(7), "{}"],
            [studentActivityGroupsCacheKey(7, 42, [1, 2]), "{}"],
        ]);
        const before = await readPhaseContentGenerationWith(redis, 7);
        const oldKeys = [
            studentActivityTasksCacheKey(7, before, [1, 2]),
            studentActivityResponsesCacheKey(7, before, 42, [2, 1]),
            studentActivityPeerResponsesCacheKey(7, before, 42),
            studentPhaseTasksCacheKey(before, 70),
            studentPreviousGroupResponsesCacheKey(before, 70, 5, [1]),
        ];

        await invalidatePhaseContentCachesWith(redis, "7");

        const after = await readPhaseContentGenerationWith(redis, 7);
        assert.notEqual(after, before);
        assert.equal(redis.ttls.get("ethicappsession:7:content_generation"),
            STUDENT_PHASE_CONTENT_GENERATION_TTL_SECONDS);
        assert.ok(redis.calls.some(call => call[0] === "del"
            && call[1] === "descriptor:7:v2" && call[2] === "session:7:phases:v2"));
        assert.ok(redis.store.has(`ethicapp${studentActivityGroupsCacheKey(7, 42, [1, 2])}`),
            "the groups are kept");
        const newKeys = [
            studentActivityTasksCacheKey(7, after, [1, 2]),
            studentActivityResponsesCacheKey(7, after, 42, [2, 1]),
            studentActivityPeerResponsesCacheKey(7, after, 42),
            studentPhaseTasksCacheKey(after, 70),
            studentPreviousGroupResponsesCacheKey(after, 70, 5, [1]),
        ];
        newKeys.forEach((key, index) => assert.notEqual(key, oldKeys[index]));
        assert.ok(!redis.calls.some(call => call[0] === "scan" || call[0] === "unlink"),
            "no SCAN deletion");
    });

    it("names the session, the generation and the phase numbers in the content keys", () => {
        assert.equal(studentActivityTasksCacheKey("7", "abc", [2, "1"]), "tasks:7:g:abc:phases:1,2:v3");
        assert.equal(studentActivityResponsesCacheKey(7, "abc", 42, [1]),
            "responses:7:g:abc:42:1:v3");
        assert.equal(studentActivityPeerResponsesCacheKey(7, "abc", 42),
            "session:7:user:42:peer_responses:g:abc:v3");
        assert.equal(studentPhaseTasksCacheKey("abc", 70), "phase:70:tasks:g:abc:v3");
        assert.equal(studentPreviousGroupResponsesCacheKey("abc", 70, 5, [2, 1]),
            "phase:70:group:5:previous_group_responses:g:abc:v3:1,2");
    });
});
