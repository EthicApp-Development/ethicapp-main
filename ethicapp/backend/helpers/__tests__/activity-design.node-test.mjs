// The reader of the design an activity runs (#1368, epic #1364): its
// snapshot, or the live design for an activity without one. The queries are
// answered by a fake `query`, as rpg2.execSQL would answer them.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    PHASE_ACTIVITY_DESIGN_DOCUMENT_SQL,
    SESSION_ACTIVITY_DESIGN_DOCUMENT_SQL,
    activityDesignDocumentSql,
    designPhaseByNumber,
    getActivityDesign,
    getActivityDesignByPhaseId,
    getActivityPhaseByNumber,
    getActivityPhaseByPhaseId,
} from "../activity-design.js";

const flat = sql => sql.replace(/\s+/gu, " ").trim();

const FIRST_KEY = "f611309f-8bd8-4872-be0b-64eb4e6d96b4";
const SECOND_KEY = "0b0d8f6e-3f39-4c4e-9a43-5d8a7a1c2b10";
const DOCUMENT = Object.freeze({
    schemaVersion: "ethicapp-design/v2",
    title:         "Privacy",
    phases:        [
        { key: FIRST_KEY, mode: "individual", items: [] },
        { key: SECOND_KEY, mode: "team", items: [] },
    ],
});

// A fake rpg2.execSQL: `rows(sql, value)` answers each statement, and every
// call is recorded with its plain parameter values.
function fakeQuery(rows) {
    const calls = [];
    const query = async ({ sql, sqlParams }) => {
        const values = sqlParams.map(param => JSON.parse(param).name);
        calls.push({ sql, values });
        return rows(sql, ...values);
    };
    return { query, calls };
}

describe("activityDesignDocumentSql", () => {
    it("reads the snapshot, and falls back to the live design", () => {
        assert.equal(activityDesignDocumentSql(), "COALESCE(a.design_snapshot, d.design)");
        assert.equal(activityDesignDocumentSql("activity", "designs"),
            "COALESCE(activity.design_snapshot, designs.design)");
    });

    it("is what both statements select, for the session's latest activity", () => {
        for (const sql of [SESSION_ACTIVITY_DESIGN_DOCUMENT_SQL, PHASE_ACTIVITY_DESIGN_DOCUMENT_SQL]) {
            assert.ok(flat(sql).includes("COALESCE(a.design_snapshot, d.design) AS design"));
            assert.match(flat(sql), /ORDER BY (?:a|latest)\.id DESC LIMIT 1/u);
        }
        assert.ok(flat(PHASE_ACTIVITY_DESIGN_DOCUMENT_SQL)
            .includes("st.sesid AS session_id, st.number AS phase_number"));
    });
});

describe("designPhaseByNumber", () => {
    it("is the phase at a number from 1, with its key", () => {
        assert.equal(designPhaseByNumber(DOCUMENT, 1).key, FIRST_KEY);
        assert.equal(designPhaseByNumber(DOCUMENT, "2").key, SECOND_KEY);
    });

    it("is null outside the phases or without them", () => {
        for (const number of [0, 3, -1, 1.5, "x", null, undefined]) {
            assert.equal(designPhaseByNumber(DOCUMENT, number), null, String(number));
        }
        for (const design of [null, {}, { phases: "no" }, { phases: [null] }]) {
            assert.equal(designPhaseByNumber(design, 1), null, JSON.stringify(design));
        }
    });
});

describe("getActivityDesign", () => {
    it("answers the document of the session's activity", async () => {
        const { query, calls } = fakeQuery(() => [{ design: DOCUMENT }]);

        assert.deepEqual(await getActivityDesign("12", { query }), DOCUMENT);
        assert.deepEqual(calls, [{ sql: SESSION_ACTIVITY_DESIGN_DOCUMENT_SQL, values: [12] }]);
    });

    it("parses a document that comes back as text", async () => {
        const { query } = fakeQuery(() => [{ design: JSON.stringify(DOCUMENT) }]);

        assert.deepEqual(await getActivityDesign(12, { query }), DOCUMENT);
    });

    it("is null for a session without an activity, or without a document", async () => {
        for (const rows of [[], [{ design: null }], [{ design: "not json" }], undefined]) {
            const { query } = fakeQuery(() => rows);
            assert.equal(await getActivityDesign(12, { query }), null, JSON.stringify(rows));
        }
    });

    it("does not query for an id that is not a positive integer", async () => {
        const { query, calls } = fakeQuery(() => [{ design: DOCUMENT }]);

        for (const id of [undefined, null, 0, -3, "abc", 1.5]) {
            assert.equal(await getActivityDesign(id, { query }), null, String(id));
        }
        assert.deepEqual(calls, []);
    });
});

describe("getActivityPhaseByNumber", () => {
    it("answers the phase of the activity's design at the number, with its key", async () => {
        const { query } = fakeQuery(() => [{ design: DOCUMENT }]);

        assert.deepEqual(await getActivityPhaseByNumber(12, 2, { query }), DOCUMENT.phases[1]);
    });

    it("is null for a number the design has no phase for, without querying for a bad one", async () => {
        const { query, calls } = fakeQuery(() => [{ design: DOCUMENT }]);

        assert.equal(await getActivityPhaseByNumber(12, 3, { query }), null);
        assert.equal(calls.length, 1);
        assert.equal(await getActivityPhaseByNumber(12, 0, { query }), null);
        assert.equal(calls.length, 1);
    });

    it("is null for a session without an activity", async () => {
        const { query } = fakeQuery(() => []);

        assert.equal(await getActivityPhaseByNumber(12, 1, { query }), null);
    });
});

describe("getActivityDesignByPhaseId and getActivityPhaseByPhaseId", () => {
    const located = () => fakeQuery(() => [{ session_id: "12", phase_number: 2, design: DOCUMENT }]);

    it("locate the phase by its session and number, through stages", async () => {
        const { query, calls } = located();

        assert.deepEqual(await getActivityDesignByPhaseId("400", { query }), {
            sessionId: 12,
            number:    2,
            design:    DOCUMENT,
        });
        assert.deepEqual(calls, [{ sql: PHASE_ACTIVITY_DESIGN_DOCUMENT_SQL, values: [400] }]);
    });

    it("answer the design phase at the phase's number, with its key", async () => {
        const { query } = located();

        const phase = await getActivityPhaseByPhaseId(400, { query });
        assert.equal(phase.key, SECOND_KEY);
        assert.deepEqual(phase, DOCUMENT.phases[1]);
    });

    it("are null for an unknown phase", async () => {
        const { query } = fakeQuery(() => []);

        assert.equal(await getActivityDesignByPhaseId(400, { query }), null);
        assert.equal(await getActivityPhaseByPhaseId(400, { query }), null);
    });

    it("give no design for a phase whose session has no activity", async () => {
        const { query } = fakeQuery(() => [{ session_id: 12, phase_number: 1, design: null }]);

        assert.deepEqual(await getActivityDesignByPhaseId(400, { query }),
            { sessionId: 12, number: 1, design: null });
        assert.equal(await getActivityPhaseByPhaseId(400, { query }), null);
    });

    it("give no phase for a number past the design's phases", async () => {
        const { query } = fakeQuery(() => [{ session_id: 12, phase_number: 5, design: DOCUMENT }]);

        assert.equal(await getActivityPhaseByPhaseId(400, { query }), null);
    });

    it("do not query for an id that is not a positive integer", async () => {
        const { query, calls } = located();

        assert.equal(await getActivityDesignByPhaseId("x", { query }), null);
        assert.equal(await getActivityPhaseByPhaseId(0, { query }), null);
        assert.deepEqual(calls, []);
    });
});
