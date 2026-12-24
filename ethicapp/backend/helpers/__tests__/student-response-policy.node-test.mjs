// The response submission policy (#927, epic #923): one test per refusal,
// and the students it must let through, a student without a group in a team
// phase among them; and the grace window for the previous phase after an
// automatic advance (#1114, epic #1105). Responses answer item instances
// (#1372): the policy finds the instance among the session's own that are
// not superseded. The database reads are replaced by fakes over a small
// in-memory activity, so nothing here needs PostgreSQL. The item instance
// fake applies no rule of its own: it answers the rows the query returns,
// listed per session, and the query's filters are asserted on its SQL. The
// integration suites run the same rules against the real SQL
// (controllers/activities/__tests__/deadline-grace-window.integration-test.mjs
// and response-history.integration-test.mjs, a superseded instance there).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    DEADLINE_GRACE_WINDOW_SECONDS,
    ITEM_SUPERSEDED_REFUSAL,
    RESPONSE_REFUSAL_CODES,
    STUDENT_RESPONSE_ITEM_INSTANCE_SQL,
    STUDENT_RESPONSE_REFUSED_EVENT,
    evaluateStudentResponse,
    isWithinDeadlineGraceWindow,
    previousPhaseTakesAnswers,
} from "../student-response-policy.js";

const STUDENT = 9;
const GROUPLESS_STUDENT = 14;
const OUTSIDER = 11;
const FORGOTTEN_STUDENT = 13;

const SESSION_ID = 10;
const OTHER_SESSION_ID = 20;
const UNKNOWN_SESSION_ID = 999;

const EARLIER_PHASE = 98;
const PREVIOUS_PHASE = 99;
const INDIVIDUAL_PHASE = 100;
const TEAM_PHASE = 101;
const OTHER_SESSION_PREVIOUS_PHASE = 199;

// Item instances.
const ITEM = 1;
const TEAM_ITEM = 2;
const PREVIOUS_ITEM = 3;
const EARLIER_ITEM = 4;
const SUPERSEDED_ITEM = 5;
const OTHER_SESSION_ITEM = 6;

const IN_PROGRESS = 2;
const FINISHED = 3;

// The activity the fakes answer for. The team phase has a group for STUDENT
// only: GROUPLESS_STUDENT joined after the groups were formed. By default the
// teacher started the current phase a minute ago, after EARLIER_PHASE and
// PREVIOUS_PHASE.
function activity(overrides = {}) {
    return {
        sessions: new Map([
            [SESSION_ID, {
                status:                            IN_PROGRESS,
                archived:                          false,
                current_stage:                     INDIVIDUAL_PHASE,
                current_phase_start_trigger:       "teacher",
                current_phase_seconds_since_start: "60.000000",
                previous_phase_id:                 PREVIOUS_PHASE,
                participants:                      [STUDENT, GROUPLESS_STUDENT, FORGOTTEN_STUDENT],
                ...overrides,
            }],
            [OTHER_SESSION_ID, {
                status:                            IN_PROGRESS,
                archived:                          false,
                current_stage:                     200,
                current_phase_start_trigger:       "deadline",
                current_phase_seconds_since_start: "1.000000",
                previous_phase_id:                 OTHER_SESSION_PREVIOUS_PHASE,
                participants:                      [OUTSIDER],
            }],
        ]),
        // What STUDENT_RESPONSE_ITEM_INSTANCE_SQL returns for each session:
        // the phase of each instance it finds. SUPERSEDED_ITEM, of the
        // current phase of SESSION_ID, is superseded (#1430), and
        // OTHER_SESSION_ITEM is another session's: the query does not find it
        // for SESSION_ID.
        itemInstanceRows: new Map([
            [SESSION_ID, new Map([
                [ITEM, INDIVIDUAL_PHASE],
                [SUPERSEDED_ITEM, INDIVIDUAL_PHASE],
                [TEAM_ITEM, TEAM_PHASE],
                [PREVIOUS_ITEM, PREVIOUS_PHASE],
                [EARLIER_ITEM, EARLIER_PHASE],
            ])],
            [OTHER_SESSION_ID, new Map([
                [OTHER_SESSION_ITEM, OTHER_SESSION_PREVIOUS_PHASE],
            ])],
        ]),
        superseded: new Set([SUPERSEDED_ITEM]),
        anonymized: new Set([FORGOTTEN_STUDENT]),
    };
}

// The current phase was started by the deadline runner `seconds` ago.
function afterDeadlineAdvance(seconds = "2.500000", overrides = {}) {
    return activity({
        current_phase_start_trigger:       "deadline",
        current_phase_seconds_since_start: seconds,
        ...overrides,
    });
}

function instance(id, phaseId, superseded = false) {
    return {
        id,
        phaseId,
        itemKey:    `key-${id}`,
        itemType:   "semantic-differential",
        definition: { points: 5 },
        revision:   1,
        superseded,
    };
}

function fakes(world = activity()) {
    const calls = { readSession: 0, findItemInstance: [], warnings: [] };
    return {
        calls,
        dependencies: {
            // The participant rule: enrolled, with an account not anonymized.
            isParticipant: async (sessionId, userId) => !world.anonymized.has(userId)
                && (world.sessions.get(sessionId)?.participants.includes(userId) ?? false),
            readSession: async (sessionId) => {
                calls.readSession += 1;
                const session = world.sessions.get(sessionId);
                if (!session) {
                    return null;
                }
                // A row of STUDENT_RESPONSE_SESSION_SQL: the session without
                // its participants.
                const row = { ...session };
                delete row.participants;
                return row;
            },
            // The row STUDENT_RESPONSE_ITEM_INSTANCE_SQL returns for the
            // lookup, as listed in the world; no filter of its own.
            findItemInstance: async (lookup) => {
                calls.findItemInstance.push(lookup);
                const phaseId = world.itemInstanceRows.get(lookup.sessionId)?.get(lookup.itemInstanceId);
                return phaseId === undefined
                    ? null
                    : instance(lookup.itemInstanceId, phaseId,
                        world.superseded.has(lookup.itemInstanceId));
            },
            warn: (message, entry) => calls.warnings.push({ message, entry }),
        },
    };
}

function evaluate(request, dependencies) {
    return evaluateStudentResponse({
        sessionId:      SESSION_ID,
        userId:         STUDENT,
        itemInstanceId: ITEM,
        phaseId:        INDIVIDUAL_PHASE,
        ...request,
    }, dependencies);
}

const NOT_IN_PHASE = Object.freeze({
    allowed: false,
    status:  400,
    code:    RESPONSE_REFUSAL_CODES.QUESTION_NOT_IN_PHASE,
    error:   "Item not found in the current phase.",
});

// Wave 4 contract 19 (#1430).
const SUPERSEDED = Object.freeze({
    allowed: false,
    status:  409,
    code:    "ITEM_SUPERSEDED",
    error:   "The phase was restarted and this item was replaced. Reload it to answer again.",
});

describe("student response policy: refusals", () => {
    it("answers a student of another session as an unknown session, and logs it", async () => {
        const { calls, dependencies } = fakes();

        const decision = await evaluate({ sessionId: OTHER_SESSION_ID }, dependencies);

        assert.deepEqual(decision, {
            allowed: false,
            status:  404,
            code:    RESPONSE_REFUSAL_CODES.SESSION_NOT_FOUND,
            error:   "Session not found.",
        });
        assert.equal(calls.readSession, 0);
        assert.deepEqual(calls.warnings, [{
            message: "[security] Refused a student response.",
            entry:   {
                event:     STUDENT_RESPONSE_REFUSED_EVENT,
                userId:    STUDENT,
                sessionId: OTHER_SESSION_ID,
            },
        }]);
    });

    it("answers an anonymized student as an unknown session", async () => {
        const { calls, dependencies } = fakes();

        const decision = await evaluate({ userId: FORGOTTEN_STUDENT }, dependencies);

        assert.equal(decision.status, 404);
        assert.equal(decision.code, RESPONSE_REFUSAL_CODES.SESSION_NOT_FOUND);
        assert.equal(decision.error, "Session not found.");
        assert.equal(calls.readSession, 0);
    });

    it("answers an unknown session with the same 404", async () => {
        const { dependencies } = fakes();

        const unknown = await evaluate({ sessionId: UNKNOWN_SESSION_ID }, dependencies);
        const foreign = await evaluate({ sessionId: OTHER_SESSION_ID }, dependencies);

        assert.deepEqual(unknown, foreign);
    });

    it("refuses a finished activity, which has no current phase", async () => {
        const { calls, dependencies } = fakes(activity({ status: FINISHED, current_stage: null }));

        const decision = await evaluate({}, dependencies);

        assert.equal(decision.status, 409);
        assert.equal(decision.code, RESPONSE_REFUSAL_CODES.ACTIVITY_FINISHED);
        assert.deepEqual(calls.findItemInstance, []);
    });

    it("refuses an archived activity", async () => {
        const { calls, dependencies } = fakes(activity({ archived: true }));

        const decision = await evaluate({}, dependencies);

        assert.equal(decision.status, 409);
        assert.equal(decision.code, RESPONSE_REFUSAL_CODES.ACTIVITY_FINISHED);
        assert.deepEqual(calls.findItemInstance, []);
    });

    it("refuses an activity with no active phase", async () => {
        const { dependencies } = fakes(activity({ status: 1, current_stage: null }));

        const decision = await evaluate({}, dependencies);

        assert.deepEqual(decision, {
            allowed: false,
            status:  409,
            code:    RESPONSE_REFUSAL_CODES.NO_ACTIVE_PHASE,
            error:   "Session has no active phase.",
        });
    });

    it("refuses a response to a phase that is no longer the current one", async () => {
        const { calls, dependencies } = fakes(activity({ current_stage: TEAM_PHASE }));

        const decision = await evaluate({}, dependencies);

        assert.equal(decision.status, 409);
        assert.equal(decision.code, RESPONSE_REFUSAL_CODES.PHASE_CHANGED);
        assert.deepEqual(calls.findItemInstance, []);
    });

    it("refuses an item instance of an old phase without phaseId as a changed phase", async () => {
        const { calls, dependencies } = fakes(activity({ current_stage: TEAM_PHASE }));

        const decision = await evaluate({ phaseId: undefined }, dependencies);

        assert.equal(decision.status, 409);
        assert.equal(decision.code, RESPONSE_REFUSAL_CODES.PHASE_CHANGED);
        assert.deepEqual(calls.findItemInstance, [{ itemInstanceId: ITEM, sessionId: SESSION_ID }]);
    });

    it("treats a phaseId that is not a phase id as a changed phase", async () => {
        const { dependencies } = fakes();

        const decision = await evaluate({ phaseId: "abc" }, dependencies);

        assert.equal(decision.code, RESPONSE_REFUSAL_CODES.PHASE_CHANGED);
    });

    it("refuses an item instance of another phase of the session", async () => {
        const { dependencies } = fakes();

        assert.deepEqual(await evaluate({ itemInstanceId: TEAM_ITEM }, dependencies), NOT_IN_PHASE);
    });

    it("finds the item instance with a query limited to the session, superseded or not",
        () => {
            assert.match(STUDENT_RESPONSE_ITEM_INSTANCE_SQL, /FROM item_instances\s+WHERE id = \$1/u);
            assert.match(STUDENT_RESPONSE_ITEM_INSTANCE_SQL, /AND session_id = \$2/u);
            assert.match(STUDENT_RESPONSE_ITEM_INSTANCE_SQL,
                /superseded_at IS NOT NULL AS superseded/u);
            assert.doesNotMatch(STUDENT_RESPONSE_ITEM_INSTANCE_SQL, /superseded_at IS NULL/u);
        });

    it("refuses a superseded item instance with 409 ITEM_SUPERSEDED, with or without phaseId",
        async () => {
            const { dependencies } = fakes();

            for (const phaseId of [INDIVIDUAL_PHASE, undefined]) {
                assert.deepEqual(
                    await evaluate({ itemInstanceId: SUPERSEDED_ITEM, phaseId }, dependencies),
                    SUPERSEDED, `with phase ${phaseId}`);
            }
            assert.deepEqual(RESPONSE_REFUSAL_CODES.ITEM_SUPERSEDED, "ITEM_SUPERSEDED");
            assert.deepEqual({ allowed: false, ...ITEM_SUPERSEDED_REFUSAL }, SUPERSEDED);
        });

    it("refuses a superseded item instance of another phase than the one given as not in it",
        async () => {
            const { dependencies } = fakes(activity({ current_stage: TEAM_PHASE }));

            assert.deepEqual(await evaluate(
                { itemInstanceId: SUPERSEDED_ITEM, phaseId: TEAM_PHASE }, dependencies),
            NOT_IN_PHASE);
        });

    it("looks the item instance up in the route's session", async () => {
        const { calls, dependencies } = fakes();

        await evaluate({ itemInstanceId: SUPERSEDED_ITEM }, dependencies);
        await evaluate({ itemInstanceId: OTHER_SESSION_ITEM }, dependencies);

        assert.deepEqual(calls.findItemInstance, [
            { itemInstanceId: SUPERSEDED_ITEM, sessionId: SESSION_ID },
            { itemInstanceId: OTHER_SESSION_ITEM, sessionId: SESSION_ID },
        ]);
    });

    it("refuses an item instance of another session, an unknown one "
        + "and an id that is not an id", async () => {
        const { calls, dependencies } = fakes();

        for (const itemInstanceId of [OTHER_SESSION_ITEM, 777, "x", null]) {
            for (const phaseId of [INDIVIDUAL_PHASE, undefined]) {
                assert.deepEqual(await evaluate({ itemInstanceId, phaseId }, dependencies),
                    NOT_IN_PHASE, `${itemInstanceId} with phase ${phaseId}`);
            }
        }
        // An id that is not an id reads nothing.
        assert.equal(calls.findItemInstance.length, 4);
    });

    it("no longer refuses by design type", async () => {
        const { dependencies } = fakes(activity({ design_type: null }));

        const decision = await evaluate({}, dependencies);

        assert.equal(decision.allowed, true);
    });
});

describe("student response policy: enrolled students", () => {
    it("lets a student answer the current individual phase", async () => {
        const { calls, dependencies } = fakes();

        const decision = await evaluate({}, dependencies);

        assert.deepEqual(decision, {
            allowed:       true,
            phaseId:       INDIVIDUAL_PHASE,
            previousPhase: false,
            itemInstance:  instance(ITEM, INDIVIDUAL_PHASE),
        });
        assert.deepEqual(calls.findItemInstance, [{ itemInstanceId: ITEM, sessionId: SESSION_ID }]);
        assert.deepEqual(calls.warnings, []);
    });

    it("lets a student with a group answer a team phase", async () => {
        const { dependencies } = fakes(activity({ current_stage: TEAM_PHASE }));

        const decision = await evaluate({ itemInstanceId: TEAM_ITEM, phaseId: TEAM_PHASE },
            dependencies);

        assert.equal(decision.allowed, true);
        assert.equal(decision.phaseId, TEAM_PHASE);
    });

    it("lets a student without a group answer a team phase (#930)", async () => {
        const { dependencies } = fakes(activity({ current_stage: TEAM_PHASE }));

        const decision = await evaluate({
            userId:         GROUPLESS_STUDENT,
            itemInstanceId: TEAM_ITEM,
            phaseId:        TEAM_PHASE,
        }, dependencies);

        assert.equal(decision.allowed, true);
        assert.equal(decision.phaseId, TEAM_PHASE);
        assert.equal(decision.itemInstance.id, TEAM_ITEM);
    });

    it("accepts a request without phaseId, or with it or the instance id as a string", async () => {
        const { dependencies } = fakes();

        const withoutPhase = await evaluate({ phaseId: undefined }, dependencies);
        const nullPhase = await evaluate({ phaseId: null }, dependencies);
        const asString = await evaluate({
            phaseId:        String(INDIVIDUAL_PHASE),
            itemInstanceId: String(ITEM),
        }, dependencies);

        for (const decision of [withoutPhase, nullPhase, asString]) {
            assert.equal(decision.allowed, true);
            assert.equal(decision.phaseId, INDIVIDUAL_PHASE);
        }
    });
});

describe("student response policy: grace window after an automatic advance (#1114)", () => {
    const previousAnswer = (overrides = {}) => ({
        itemInstanceId: PREVIOUS_ITEM,
        phaseId:        PREVIOUS_PHASE,
        ...overrides,
    });

    it("accepts an answer to the previous phase, and sends it to that phase", async () => {
        const { calls, dependencies } = fakes(afterDeadlineAdvance());

        const decision = await evaluate(previousAnswer(), dependencies);

        assert.deepEqual(decision, {
            allowed:       true,
            phaseId:       PREVIOUS_PHASE,
            previousPhase: true,
            itemInstance:  instance(PREVIOUS_ITEM, PREVIOUS_PHASE),
        });
        assert.deepEqual(calls.findItemInstance,
            [{ itemInstanceId: PREVIOUS_ITEM, sessionId: SESSION_ID }]);
    });

    it("takes the previous phase from the item instance when there is no phaseId", async () => {
        const { dependencies } = fakes(afterDeadlineAdvance("0.2"));

        const decision = await evaluate(previousAnswer({ phaseId: undefined }), dependencies);

        assert.equal(decision.allowed, true);
        assert.equal(decision.phaseId, PREVIOUS_PHASE);
        assert.equal(decision.previousPhase, true);
    });

    it("accepts the previous phase's id as a string", async () => {
        const { dependencies } = fakes(afterDeadlineAdvance("0.2"));

        const decision = await evaluate(previousAnswer({ phaseId: String(PREVIOUS_PHASE) }),
            dependencies);

        assert.equal(decision.allowed, true);
        assert.equal(decision.phaseId, PREVIOUS_PHASE);
    });

    it("keeps accepting the current phase in the window, as a current answer", async () => {
        const { dependencies } = fakes(afterDeadlineAdvance());

        const withPhase = await evaluate({}, dependencies);
        const withoutPhase = await evaluate({ phaseId: undefined }, dependencies);

        for (const decision of [withPhase, withoutPhase]) {
            assert.equal(decision.allowed, true);
            assert.equal(decision.phaseId, INDIVIDUAL_PHASE);
            assert.equal(decision.previousPhase, false);
        }
    });

    it("refuses the previous phase once the window has passed", async () => {
        for (const seconds of [String(DEADLINE_GRACE_WINDOW_SECONDS), "15.000001", "3600"]) {
            for (const phaseId of [PREVIOUS_PHASE, undefined]) {
                const { dependencies } = fakes(afterDeadlineAdvance(seconds));

                const decision = await evaluate(previousAnswer({ phaseId }), dependencies);

                assert.equal(decision.status, 409, `after ${seconds} s`);
                assert.equal(decision.code, RESPONSE_REFUSAL_CODES.PHASE_CHANGED);
            }
        }
    });

    it("refuses the previous phase after a teacher's advance, however recent", async () => {
        const { calls, dependencies } = fakes(activity({
            current_phase_start_trigger:       "teacher",
            current_phase_seconds_since_start: "0.5",
        }));

        const decision = await evaluate(previousAnswer(), dependencies);

        assert.equal(decision.code, RESPONSE_REFUSAL_CODES.PHASE_CHANGED);
        assert.deepEqual(calls.findItemInstance, []);
    });

    it("refuses an older phase in the window", async () => {
        const { calls, dependencies } = fakes(afterDeadlineAdvance());

        const decision = await evaluate({ itemInstanceId: EARLIER_ITEM, phaseId: EARLIER_PHASE },
            dependencies);
        const withoutPhase = await evaluate({ itemInstanceId: EARLIER_ITEM, phaseId: undefined },
            dependencies);

        assert.equal(decision.code, RESPONSE_REFUSAL_CODES.PHASE_CHANGED);
        assert.equal(withoutPhase.code, RESPONSE_REFUSAL_CODES.PHASE_CHANGED);
        assert.equal(calls.findItemInstance.length, 1);
    });

    it("refuses a phase of another session, even the previous phase there", async () => {
        const { calls, dependencies } = fakes(afterDeadlineAdvance());

        const decision = await evaluate(previousAnswer({ phaseId: OTHER_SESSION_PREVIOUS_PHASE }),
            dependencies);

        assert.equal(decision.code, RESPONSE_REFUSAL_CODES.PHASE_CHANGED);
        assert.deepEqual(calls.findItemInstance, []);
    });

    it("refuses any other phase while the first phase is current", async () => {
        // The first phase has no previous one; the deadline runner never
        // starts it, but the rule holds whatever its trigger.
        const { dependencies } = fakes(afterDeadlineAdvance("1", { previous_phase_id: null }));

        const decision = await evaluate(previousAnswer(), dependencies);

        assert.equal(decision.code, RESPONSE_REFUSAL_CODES.PHASE_CHANGED);
    });

    it("refuses the previous phase when the current one has no recorded start", async () => {
        // A phase started before V45 has neither started_at nor start_trigger.
        const { dependencies } = fakes(activity({
            current_phase_start_trigger:       null,
            current_phase_seconds_since_start: null,
        }));

        const decision = await evaluate(previousAnswer(), dependencies);

        assert.equal(decision.code, RESPONSE_REFUSAL_CODES.PHASE_CHANGED);
    });

    it("refuses an item instance that is not in the previous phase", async () => {
        const { calls, dependencies } = fakes(afterDeadlineAdvance());

        const decision = await evaluate({ itemInstanceId: ITEM, phaseId: PREVIOUS_PHASE },
            dependencies);

        assert.deepEqual(decision, NOT_IN_PHASE);
        assert.deepEqual(calls.findItemInstance, [{ itemInstanceId: ITEM, sessionId: SESSION_ID }]);
    });

    it("refuses a student of another session before reading anything", async () => {
        const { calls, dependencies } = fakes(afterDeadlineAdvance());

        const decision = await evaluate(previousAnswer({ userId: OUTSIDER }), dependencies);

        assert.equal(decision.code, RESPONSE_REFUSAL_CODES.SESSION_NOT_FOUND);
        assert.equal(calls.readSession, 0);
    });

    it("refuses a finished activity in the window", async () => {
        const { dependencies } = fakes(afterDeadlineAdvance("1", {
            status:        FINISHED,
            current_stage: null,
        }));

        const decision = await evaluate(previousAnswer(), dependencies);

        assert.equal(decision.code, RESPONSE_REFUSAL_CODES.ACTIVITY_FINISHED);
    });
});

describe("isWithinDeadlineGraceWindow", () => {
    it("is open for less than the window after a deadline start", () => {
        assert.equal(DEADLINE_GRACE_WINDOW_SECONDS, 15);
        for (const secondsSinceStart of [0, "0.000000", 14.999, "14.999999"]) {
            assert.equal(isWithinDeadlineGraceWindow({
                startTrigger: "deadline",
                secondsSinceStart,
            }), true, String(secondsSinceStart));
        }
    });

    it("is closed from the window's end, and without a deadline start", () => {
        const closed = [
            { startTrigger: "deadline", secondsSinceStart: 15 },
            { startTrigger: "deadline", secondsSinceStart: "15.000000" },
            { startTrigger: "deadline", secondsSinceStart: null },
            { startTrigger: "deadline", secondsSinceStart: undefined },
            { startTrigger: "deadline", secondsSinceStart: "not a number" },
            { startTrigger: "teacher", secondsSinceStart: 1 },
            { startTrigger: null, secondsSinceStart: 1 },
        ];
        for (const phase of closed) {
            assert.equal(isWithinDeadlineGraceWindow(phase), false, JSON.stringify(phase));
        }
    });
});

describe("previousPhaseTakesAnswers", () => {
    it("reads the phase's start and applies the window", async () => {
        const starts = new Map([
            [1, { start_trigger: "deadline", seconds_since_start: "3.2" }],
            [2, { start_trigger: "deadline", seconds_since_start: "20" }],
            [3, { start_trigger: "teacher", seconds_since_start: "3.2" }],
        ]);
        const readPhaseStart = async phaseId => starts.get(phaseId) ?? null;

        const answers = await Promise.all([1, 2, 3, 4].map(phaseId =>
            previousPhaseTakesAnswers(phaseId, { readPhaseStart })));

        assert.deepEqual(answers, [true, false, false, false]);
    });
});
