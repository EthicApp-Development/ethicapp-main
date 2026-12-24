// invalidateCachedStudentPhaseContent() (#1417, wave 2 contract 3 of epic
// #1414; #1430, wave 4 contract 22): the wrapper a phase restart and an item
// correction call after their commit. It replaces the session's content
// generation and drops the descriptor and the phase list, whatever the
// phases it is given, without reading the database or scanning Redis. Redis
// is a fake.
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import redisClient from "../../db/redis.js";
import { invalidateCachedStudentPhaseContent } from "../student-activity-state-helper.js";
import { STUDENT_PHASE_CONTENT_GENERATION_TTL_SECONDS } from "../student-phase-state-cache.js";

after(() => {
    // The client starts connecting on import; no test here reaches Redis.
    redisClient.disconnect();
});

function recordingRedis() {
    const calls = [];
    return {
        calls,
        options: { keyPrefix: "ethicapp" },
        async set(key, value, ...options) {
            calls.push(["set", key, ...options]);
            return "OK";
        },
        async del(...keys) {
            calls.push(["del", ...keys]);
        },
    };
}

describe("invalidateCachedStudentPhaseContent (#1417, #1430)", () => {
    for (const [label, options] of [
        ["the phases it is given", { phaseIds: [70] }],
        ["no phase", {}],
        ["no options", undefined],
    ]) {
        it(`replaces the generation and drops the descriptor and phase list, given ${label}`,
            async () => {
                const redis = recordingRedis();

                await invalidateCachedStudentPhaseContent(7, options, { redis });

                assert.deepEqual(redis.calls, [
                    ["set", "session:7:content_generation", "EX",
                        STUDENT_PHASE_CONTENT_GENERATION_TTL_SECONDS],
                    ["del", "descriptor:7:v2", "session:7:phases:v2"],
                ]);
            });
    }
});
