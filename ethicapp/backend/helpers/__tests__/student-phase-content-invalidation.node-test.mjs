// invalidateCachedStudentPhaseContent() (#1417, wave 2 contract 3 of epic
// #1414): the wrapper a phase restart and an item correction call after
// their commit. It drops the phases' cached tasks for the phases it is given,
// or for every phase of the session, read from the database, when it is
// given none. Redis and PostgreSQL are fakes.
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import redisClient from "../../db/redis.js";
import {
    SESSION_PHASE_IDS_SQL,
    invalidateCachedStudentPhaseContent,
} from "../student-activity-state-helper.js";

after(() => {
    // The client starts connecting on import; no test here reaches Redis.
    redisClient.disconnect();
});

function recordingRedis() {
    const calls = [];
    return {
        calls,
        options: { keyPrefix: "ethicapp" },
        async del(...keys) {
            calls.push(["del", ...keys]);
        },
        async unlink(...keys) {
            calls.push(["unlink", ...keys]);
        },
        async scan() {
            calls.push(["scan"]);
            return ["0", []];
        },
    };
}

describe("invalidateCachedStudentPhaseContent (#1417)", () => {
    it("drops the tasks of the phases it is given, without reading the database", async () => {
        const redis = recordingRedis();
        const query = async () => assert.fail("no query expected");

        await invalidateCachedStudentPhaseContent(7, { phaseIds: [70] }, { redis, query });

        assert.deepEqual(redis.calls[0],
            ["del", "descriptor:7:v2", "session:7:phases:v2", "phase:70:tasks:v3"]);
        assert.equal(redis.calls.filter(call => call[0] === "scan").length, 4,
            "three patterns of the session and one of the phase");
    });

    it("drops the tasks of every phase of the session when it is given none", async () => {
        const redis = recordingRedis();
        const queries = [];
        const query = async (sql, params) => {
            queries.push({ sql, params });
            return [{ id: 70 }, { id: 71 }];
        };

        await invalidateCachedStudentPhaseContent("7", {}, { redis, query });

        assert.deepEqual(queries, [{ sql: SESSION_PHASE_IDS_SQL, params: [7] }]);
        assert.deepEqual(redis.calls[0], ["del", "descriptor:7:v2", "session:7:phases:v2",
            "phase:70:tasks:v3", "phase:71:tasks:v3"]);
    });
});
