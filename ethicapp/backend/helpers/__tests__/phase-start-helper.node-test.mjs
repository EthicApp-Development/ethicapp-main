// The transaction that starts an activity's next phase (#906), with a fake
// pg client that answers each statement by its SQL constant. What PostgreSQL
// itself decides (locks, constraints, the real rollback) is covered by
// phase-start.integration-test.mjs.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    ACTIVITY_DESIGN_SQL,
    CLAIM_DUE_DEADLINE_SQL,
    DELETE_LEFTOVER_PHASES_SQL,
    INSERT_PHASE_SQL,
    LEFTOVER_PHASES_SQL,
    LOCK_SESSION_SQL,
    LOCK_TEACHER_SQL,
    MARK_DEADLINE_HANDLED_SQL,
    PHASE_NUMBER_SQL,
    checkPhaseCaseInputs,
    createPhaseStarter,
    phaseColumns,
    phaseDesignProblem,
    previousPhaseNumbers,
} from "../phase-start-helper.js";
import { INSERT_ITEM_INSTANCES_SQL } from "../phase-items-helper.js";
import { OPEN_CHAT_ROOMS_SQL } from "../phase-chat-rooms.js";
import { getItemTypeRegistry } from "../../services/item-types/index.js";
import {
    designKey,
    designPhase,
    designV2,
    rankableListItem,
    semanticDifferentialItem,
} from "./phase-start-design-fixtures.mjs";
import {
    INSERT_TEAM_MEMBERS_SQL,
    INSERT_TEAM_SQL,
    LATEST_TEAM_PHASE_SQL,
    PHASE_GROUP_MEMBERS_SQL,
    SESSION_STUDENTS_SQL,
} from "../groups-helper.js";
import { TRANSITION_SESSION_SQL } from "../teacher-activity-writes.js";
import {
    invalidatePhaseStartCachesWith,
    studentActivityPhasesCacheKey,
} from "../student-phase-state-cache.js";
import { studentActivityDescriptorCacheKey } from "../student-activity-descriptor.js";

const TEACHER = 5;
const SESSION = 10;
const NEW_PHASE_ID = 501;

const NAMES = new Map([
    [LOCK_TEACHER_SQL, "LOCK_TEACHER"],
    [LOCK_SESSION_SQL, "LOCK_SESSION"],
    [PHASE_NUMBER_SQL, "PHASE_NUMBER"],
    [CLAIM_DUE_DEADLINE_SQL, "CLAIM_DUE_DEADLINE"],
    [MARK_DEADLINE_HANDLED_SQL, "MARK_DEADLINE_HANDLED"],
    [ACTIVITY_DESIGN_SQL, "ACTIVITY_DESIGN"],
    [LEFTOVER_PHASES_SQL, "LEFTOVER_PHASES"],
    [INSERT_PHASE_SQL, "INSERT_PHASE"],
    [INSERT_ITEM_INSTANCES_SQL, "INSERT_ITEM_INSTANCES"],
    [OPEN_CHAT_ROOMS_SQL, "OPEN_CHAT_ROOMS"],
    [SESSION_STUDENTS_SQL, "SESSION_STUDENTS"],
    [LATEST_TEAM_PHASE_SQL, "LATEST_TEAM_PHASE"],
    [PHASE_GROUP_MEMBERS_SQL, "PHASE_GROUP_MEMBERS"],
    [INSERT_TEAM_SQL, "INSERT_TEAM"],
    [INSERT_TEAM_MEMBERS_SQL, "INSERT_TEAM_MEMBERS"],
    [TRANSITION_SESSION_SQL, "TRANSITION_SESSION"],
    ...DELETE_LEFTOVER_PHASES_SQL.map((sql, index) => [sql, `DELETE_LEFTOVER_${index}`]),
]);

const PHASE_KEYS = [designKey(1), designKey(2), designKey(3)];
const ITEM_KEYS = [designKey(11), designKey(12), designKey(21), designKey(31)];

// Individual, then a team with chat and random groups that shows phase 1's
// responses, then an anonymous team with chat that keeps the groups and shows
// both earlier phases' responses (keys out of order).
const SD_DESIGN = designV2([
    designPhase(PHASE_KEYS[0], {
        anonymous:   true,
        stdntAmount: 3,
        items:       [
            semanticDifferentialItem(ITEM_KEYS[0], "One"),
            semanticDifferentialItem(ITEM_KEYS[1], "**Two**", {
                q_text_content_type: "text/markdown",
                just_required:       true,
            }),
        ],
    }),
    designPhase(PHASE_KEYS[1], {
        mode:               "team",
        chat:               true,
        grouping_algorithm: "random",
        stdntAmount:        2,
        prevPhasesResponse: [PHASE_KEYS[0]],
        items:              [semanticDifferentialItem(ITEM_KEYS[2], "Three")],
    }),
    designPhase(PHASE_KEYS[2], {
        mode:               "team",
        anonymous:          true,
        chat:               true,
        grouping_algorithm: "preserve",
        stdntAmount:        2,
        prevPhasesResponse: [PHASE_KEYS[1], PHASE_KEYS[0]],
        items:              [semanticDifferentialItem(ITEM_KEYS[3], "Four")],
    }),
]);

/**
 * A database for one request: the session's row, the current phase's number,
 * the design, and anything else the test needs. `deadlineDue` is whether the
 * current phase's deadline has passed and is not handled yet. `failOn` makes
 * one statement throw.
 */
function makeDatabase({
    teacherActive = true,
    session = { id: SESSION, creator: TEACHER, status: 1, current_stage: null },
    currentPhaseNumber = null,
    design = SD_DESIGN,
    leftovers = [],
    students = [],
    previousTeamPhase = null,
    previousMembers = [],
    deadlineDue = false,
    failOn = null,
    caseId = null,
} = {}) {
    const log = [];
    let nextTeamId = 900;
    const client = {
        released: false,
        async query(sql, params = []) {
            const name = NAMES.get(sql) ?? sql.trim();
            log.push({ name, params });
            if (name === failOn) {
                throw new Error(`Failed: ${name}`);
            }
            switch (name) {
            case "LOCK_TEACHER":
                return { rows: teacherActive ? [{ id: TEACHER }] : [] };
            case "LOCK_SESSION":
                return { rows: session ? [session] : [] };
            case "PHASE_NUMBER":
                return { rows: [{ number: currentPhaseNumber }] };
            case "CLAIM_DUE_DEADLINE":
                return { rows: deadlineDue ? [{ id: params[0] }] : [] };
            case "ACTIVITY_DESIGN":
                return { rows: design ? [{ design, case_id: caseId }] : [] };
            case "LEFTOVER_PHASES":
                return { rows: leftovers.map(id => ({ id })) };
            case "INSERT_PHASE":
                return { rows: [{ id: NEW_PHASE_ID }] };
            case "SESSION_STUDENTS":
                return { rows: students.map(uid => ({ uid })) };
            case "LATEST_TEAM_PHASE":
                return { rows: previousTeamPhase ? [{ id: previousTeamPhase }] : [] };
            case "PHASE_GROUP_MEMBERS":
                return { rows: previousMembers };
            case "INSERT_TEAM":
                nextTeamId += 1;
                return { rows: [{ id: nextTeamId }] };
            case "TRANSITION_SESSION":
                return { rows: [{ id: SESSION }] };
            default:
                return { rows: [] };
            }
        },
        release() {
            client.released = true;
        },
    };
    return {
        client,
        log,
        names: () => log.map(entry => entry.name),
        find:  name => log.find(entry => entry.name === name),
    };
}

// The effects after commit, recorded in the same log as the statements.
// `checkCaseInputs` replaces the case input check (#1220); by default the
// real one runs, which reads nothing for a phase without services.
function makeStarter(database, { random = () => 0, failing = {}, checkCaseInputs } = {}) {
    const hooks = [];
    const errors = [];
    const starter = createPhaseStarter({
        connect:                     async () => database.client,
        invalidateStudentPhaseState: async (sessionId) => {
            database.log.push({ name: "INVALIDATE", params: [sessionId] });
            if (failing.invalidate) {
                throw new Error("cache down");
            }
        },
        notifyPhaseStarted: async (sessionId, transition) => {
            database.log.push({ name: "NOTIFY", params: [sessionId, transition] });
            if (failing.notify) {
                throw new Error("socket down");
            }
        },
        dispatchPhaseHook: async (hookName, context) => {
            hooks.push({ hookName, context });
            if (failing.hooks) {
                throw new Error("service down");
            }
        },
        ...(checkCaseInputs ? { checkCaseInputs } : {}),
        random,
        logger: { warn() {}, error: (...args) => errors.push(args) },
    });
    return { starter, hooks, errors };
}

const START = { sessionId: SESSION, teacherId: TEACHER, expectedPhaseNumber: 0 };

describe("starting the first phase", () => {
    it("creates the phase and its items from the stored design and moves the session", async () => {
        const database = makeDatabase();
        const { starter, hooks } = makeStarter(database);

        const result = await starter.startNextPhase(START);
        await result.hooks;

        assert.equal(result.status, "started");
        assert.deepEqual(result.phase, { id: NEW_PHASE_ID, number: 1 });
        assert.deepEqual(database.names(), [
            "BEGIN",
            "LOCK_TEACHER",
            "LOCK_SESSION",
            "ACTIVITY_DESIGN",
            "LEFTOVER_PHASES",
            "INSERT_PHASE",
            "INSERT_ITEM_INSTANCES",
            "TRANSITION_SESSION",
            "COMMIT",
            "INVALIDATE",
            "NOTIFY",
        ]);
        assert.equal(database.client.released, true);
        // The students and the teacher learn which phase started, and why
        // (#1111).
        assert.deepEqual(database.find("NOTIFY").params,
            [SESSION, { phaseId: NEW_PHASE_ID, phaseNumber: 1, reason: "teacher" }]);

        assert.deepEqual(database.find("LOCK_TEACHER").params, [TEACHER]);
        assert.deepEqual(database.find("LOCK_SESSION").params, [SESSION]);
        assert.deepEqual(database.find("LEFTOVER_PHASES").params, [SESSION, 0]);
        assert.deepEqual(database.find("INSERT_PHASE").params,
            [1, "individual", true, false, SESSION, "[]", null, "teacher", null]);
        assert.deepEqual(database.find("TRANSITION_SESSION").params,
            [2, NEW_PHASE_ID, SESSION, TEACHER]);

        // The phase's items, in order, from position 0, with their keys and
        // a copy of their definitions.
        const [sessionId, phaseId, keys, positions, types, schemas, definitions] =
            database.find("INSERT_ITEM_INSTANCES").params;
        assert.deepEqual([sessionId, phaseId], [SESSION, NEW_PHASE_ID]);
        assert.deepEqual(keys, [ITEM_KEYS[0], ITEM_KEYS[1]]);
        assert.deepEqual(positions, [0, 1]);
        assert.deepEqual(types, ["semantic-differential", "semantic-differential"]);
        assert.deepEqual(schemas, ["semantic-differential/v1", "semantic-differential/v1"]);
        assert.deepEqual(definitions.map(text => JSON.parse(text)),
            SD_DESIGN.phases[0].items.map(item => item.definition));
        // An individual phase has no groups, hence no chat room.
        assert.equal(database.names().includes("OPEN_CHAT_ROOMS"), false);

        // The first phase also starts the activity.
        const context = {
            sessionId:      SESSION,
            phaseId:        NEW_PHASE_ID,
            startedPhaseId: NEW_PHASE_ID,
            endedPhaseId:   null,
        };
        assert.deepEqual(hooks, [
            { hookName: "phase-started", context },
            { hookName: "activity-started", context },
        ]);
    });

    it("refuses a phase with an item whose type is not available, writing nothing", async () => {
        const design = designV2([designPhase(PHASE_KEYS[0], {
            items: [
                semanticDifferentialItem(ITEM_KEYS[0], "One"),
                rankableListItem(ITEM_KEYS[1]),
            ],
        })]);
        const database = makeDatabase({ design });
        const { starter, hooks } = makeStarter(database);

        const result = await starter.startNextPhase(START);

        assert.deepEqual(result, {
            status:  "invalid_design",
            problem: "Item 2 of the phase has a type that is not available: \"rankable-list\"",
        });
        assert.equal(database.names().at(-1), "ROLLBACK");
        assert.equal(database.names().some(name => /^(INSERT|TRANSITION)/u.test(name)), false);
        assert.deepEqual(hooks, []);
    });

    it("refuses an item the registry does not materialize, writing nothing", async () => {
        const broken = semanticDifferentialItem(ITEM_KEYS[0], "One");
        delete broken.definition.points;
        const database = makeDatabase({
            design: designV2([designPhase(PHASE_KEYS[0], { items: [broken] })]),
        });

        const result = await makeStarter(database).starter.startNextPhase(START);

        assert.equal(result.status, "invalid_design");
        assert.match(result.problem, /Cannot materialize the item: schema-violation/u);
        assert.equal(database.names().at(-1), "ROLLBACK");
        assert.equal(database.names().includes("INSERT_PHASE"), false);
    });

    it("refuses a v1 phase, which has no items", async () => {
        const design = {
            type:   "semantic_differential",
            phases: [{ mode: "individual", questions: [{ q_text: "One" }] }],
        };
        const result = await makeStarter(makeDatabase({ design })).starter.startNextPhase(START);

        assert.deepEqual(result,
            { status: "invalid_design", problem: "The design's phase has no items." });
    });

    it("uses the item type registry it is given", async () => {
        const seen = [];
        const itemTypes = {
            isAvailable: (type) => {
                seen.push(["available", type]);
                return true;
            },
            materializeItem: (item) => {
                seen.push(["materialize", item.key]);
                return {
                    itemKey:          item.key,
                    itemType:         item.type,
                    definitionSchema: item.definitionSchema,
                    definition:       { copied: true },
                };
            },
        };
        const database = makeDatabase();
        const starter = createPhaseStarter({
            connect:                     async () => database.client,
            invalidateStudentPhaseState: async () => {},
            notifyPhaseStarted:          async () => {},
            dispatchPhaseHook:           async () => {},
            logger:                      { warn() {}, error() {} },
            itemTypes,
        });

        const result = await starter.startNextPhase(START);

        assert.equal(result.status, "started");
        assert.deepEqual(seen, [
            ["available", "semantic-differential"],
            ["available", "semantic-differential"],
            ["materialize", ITEM_KEYS[0]],
            ["materialize", ITEM_KEYS[1]],
        ]);
        assert.deepEqual(database.find("INSERT_ITEM_INSTANCES").params[6],
            ["{\"copied\":true}", "{\"copied\":true}"]);
    });
});

describe("the students' cached phase state (#1176)", () => {
    it("drops the cached descriptor and phase list once the phase is committed", async () => {
        const database = makeDatabase();
        const cached = new Set([
            studentActivityDescriptorCacheKey(SESSION),
            studentActivityPhasesCacheKey(SESSION),
        ]);
        const redis = {
            async del(...keys) {
                database.log.push({ name: "DEL", params: keys });
                keys.forEach(key => cached.delete(key));
            },
        };
        const starter = createPhaseStarter({
            connect:                     async () => database.client,
            invalidateStudentPhaseState: id => invalidatePhaseStartCachesWith(redis, id),
            notifyPhaseStarted:          async () => {},
            dispatchPhaseHook:           async () => {},
            logger:                      { warn() {}, error() {} },
        });

        const result = await starter.startNextPhase(START);
        await result.hooks;

        assert.equal(result.status, "started");
        assert.equal(cached.size, 0, "a page loaded without invalidate reads the new phase");
        const names = database.names();
        assert.ok(names.indexOf("COMMIT") < names.indexOf("DEL"));
    });
});

describe("starting a team phase", () => {
    const AT_PHASE_ONE = {
        session:            { id: SESSION, creator: TEACHER, status: 2, current_stage: 401 },
        currentPhaseNumber: 1,
    };

    it("forms random groups of the design's size, with letters per group", async () => {
        const database = makeDatabase({ ...AT_PHASE_ONE, students: [41, 42, 43, 44, 45] });
        // Always 0: the shuffle moves each student to the front in turn.
        const { starter, hooks } = makeStarter(database, { random: () => 0 });

        const result = await starter.startNextPhase({ ...START, expectedPhaseNumber: 1 });
        await result.hooks;

        assert.deepEqual(result.phase, { id: NEW_PHASE_ID, number: 2 });
        assert.deepEqual(database.names(), [
            "BEGIN",
            "LOCK_TEACHER",
            "LOCK_SESSION",
            "PHASE_NUMBER",
            "ACTIVITY_DESIGN",
            "MARK_DEADLINE_HANDLED",
            "LEFTOVER_PHASES",
            "INSERT_PHASE",
            "INSERT_ITEM_INSTANCES",
            "SESSION_STUDENTS",
            "INSERT_TEAM",
            "INSERT_TEAM",
            "INSERT_TEAM_MEMBERS",
            "OPEN_CHAT_ROOMS",
            "TRANSITION_SESSION",
            "COMMIT",
            "INVALIDATE",
            "NOTIFY",
        ]);
        assert.deepEqual(database.find("PHASE_NUMBER").params, [401]);
        // The phase it leaves will not be advanced by its deadline.
        assert.deepEqual(database.find("MARK_DEADLINE_HANDLED").params, [401]);
        assert.deepEqual(database.find("INSERT_PHASE").params,
            [2, "team", false, true, SESSION, "[1]", "2:random", "teacher", null]);
        assert.deepEqual(database.find("INSERT_TEAM").params, [SESSION, NEW_PHASE_ID]);
        // [42, 43, 44, 45, 41] shuffled: groups [42, 43] and [44, 45], and 41
        // joins the first.
        assert.deepEqual(database.find("INSERT_TEAM_MEMBERS").params, [
            [901, 901, 901, 902, 902],
            [42, 43, 41, 44, 45],
            ["A", "B", "C", "A", "B"],
        ]);
        // One chat room per group, in the groups' order.
        assert.deepEqual(database.find("OPEN_CHAT_ROOMS").params,
            [SESSION, NEW_PHASE_ID, [901, 902]]);
        assert.deepEqual(database.find("INSERT_ITEM_INSTANCES").params.slice(0, 4),
            [SESSION, NEW_PHASE_ID, [ITEM_KEYS[2]], [0]]);

        // Moving on from phase 1 does not start the activity again.
        assert.deepEqual(hooks.map(({ hookName, context }) => [hookName, context.phaseId]), [
            ["phase-ended", 401],
            ["phase-started", NEW_PHASE_ID],
        ]);
    });

    it("keeps the groups of the latest team phase, with letters in their order", async () => {
        const database = makeDatabase({
            session:            { id: SESSION, creator: TEACHER, status: 2, current_stage: 402 },
            currentPhaseNumber: 2,
            previousTeamPhase:  402,
            previousMembers:    [
                { team_id: 71, uid: 44 },
                { team_id: 71, uid: 45 },
                { team_id: 72, uid: 42 },
                { team_id: 72, uid: 43 },
                { team_id: 72, uid: 41 },
            ],
        });
        const { starter } = makeStarter(database);

        const result = await starter.startNextPhase({ ...START, expectedPhaseNumber: 2 });

        assert.deepEqual(result.phase, { id: NEW_PHASE_ID, number: 3 });
        assert.deepEqual(database.find("LATEST_TEAM_PHASE").params, [SESSION, 2]);
        assert.deepEqual(database.find("PHASE_GROUP_MEMBERS").params, [402]);
        assert.equal(database.names().includes("SESSION_STUDENTS"), false);
        assert.deepEqual(database.find("INSERT_TEAM_MEMBERS").params, [
            [901, 901, 902, 902, 902],
            [44, 45, 42, 43, 41],
            ["A", "B", "A", "B", "C"],
        ]);
        assert.deepEqual(database.find("OPEN_CHAT_ROOMS").params,
            [SESSION, NEW_PHASE_ID, [901, 902]]);
        // Phase 3 shows the responses of phases 1 and 2, by number.
        assert.equal(database.find("INSERT_PHASE").params[5], "[1,2]");
    });

    it("opens the rooms of a team phase without chat too", async () => {
        const design = JSON.parse(JSON.stringify(SD_DESIGN));
        design.phases[1].chat = false;
        const database = makeDatabase({ ...AT_PHASE_ONE, design, students: [41, 42] });

        const result = await makeStarter(database).starter
            .startNextPhase({ ...START, expectedPhaseNumber: 1 });

        assert.equal(result.status, "started");
        assert.equal(database.find("INSERT_PHASE").params[3], false);
        assert.deepEqual(database.find("OPEN_CHAT_ROOMS").params,
            [SESSION, NEW_PHASE_ID, [901]]);
    });

    it("creates no team when no student joined", async () => {
        const database = makeDatabase({ ...AT_PHASE_ONE, students: [] });
        const { starter } = makeStarter(database);

        const result = await starter.startNextPhase({ ...START, expectedPhaseNumber: 1 });

        assert.equal(result.status, "started");
        assert.equal(database.names().includes("INSERT_TEAM"), false);
        assert.equal(database.names().includes("INSERT_TEAM_MEMBERS"), false);
        assert.equal(database.names().includes("OPEN_CHAT_ROOMS"), false);
    });
});

describe("phases left by a start that failed before this transaction", () => {
    it("are removed with their items and groups before the phase is created", async () => {
        const database = makeDatabase({ leftovers: [301, 302] });
        const { starter } = makeStarter(database);

        const result = await starter.startNextPhase(START);

        assert.equal(result.status, "started");
        const names = database.names();
        const removal = names.slice(names.indexOf("LEFTOVER_PHASES") + 1,
            names.indexOf("INSERT_PHASE"));
        assert.deepEqual(removal,
            DELETE_LEFTOVER_PHASES_SQL.map((sql, index) => `DELETE_LEFTOVER_${index}`));
        for (const entry of database.log.filter(e => e.name.startsWith("DELETE_LEFTOVER_"))) {
            assert.deepEqual(entry.params, [[301, 302]]);
        }
    });
});

describe("refusals, which roll back and announce nothing", () => {
    async function refused(databaseOptions, request = START) {
        const database = makeDatabase(databaseOptions);
        const { starter, hooks } = makeStarter(database);
        const result = await starter.startNextPhase(request);
        const names = database.names();
        assert.equal(names.at(-1), "ROLLBACK");
        assert.equal(names.some(name => /^(INSERT|DELETE|TRANSITION)/u.test(name)), false);
        assert.equal(names.includes("INVALIDATE"), false);
        assert.equal(names.includes("NOTIFY"), false);
        assert.deepEqual(hooks, []);
        assert.equal(database.client.released, true);
        return { result, names };
    }

    it("refuses an anonymized teacher before locking the session", async () => {
        const { result, names } = await refused({ teacherActive: false });
        assert.deepEqual(result, { status: "forbidden" });
        assert.deepEqual(names, ["BEGIN", "LOCK_TEACHER", "ROLLBACK"]);
    });

    it("refuses a session that does not exist", async () => {
        const { result } = await refused({ session: null });
        assert.deepEqual(result, { status: "not_found" });
    });

    it("refuses another teacher's session", async () => {
        const { result } = await refused({
            session: { id: SESSION, creator: 6, status: 1, current_stage: null },
        });
        assert.deepEqual(result, { status: "forbidden" });
    });

    it("refuses a finished activity", async () => {
        const { result } = await refused({
            session: { id: SESSION, creator: TEACHER, status: 3, current_stage: null },
        });
        assert.deepEqual(result, { status: "finished" });
    });

    it("refuses when the activity is no longer at the expected phase", async () => {
        const { result } = await refused({
            session:            { id: SESSION, creator: TEACHER, status: 2, current_stage: 401 },
            currentPhaseNumber: 1,
        });
        assert.deepEqual(result, { status: "stale", currentPhaseNumber: 1 });
    });

    it("refuses a session without an activity", async () => {
        const { result } = await refused({ design: null });
        assert.deepEqual(result, { status: "not_launched" });
    });

    it("refuses when the design has no phase after the current one", async () => {
        const { result } = await refused({
            session:            { id: SESSION, creator: TEACHER, status: 2, current_stage: 403 },
            currentPhaseNumber: 3,
        }, { ...START, expectedPhaseNumber: 3 });
        assert.deepEqual(result, { status: "no_next_phase", currentPhaseNumber: 3 });
    });

    it("refuses a design phase that cannot be started", async () => {
        const design = designV2([designPhase(PHASE_KEYS[0], {
            mode:               "team",
            grouping_algorithm: "alphabetical",
            stdntAmount:        3,
        })]);
        const { result } = await refused({ design });
        assert.deepEqual(result, {
            status:  "invalid_design",
            problem: "Unsupported grouping algorithm: alphabetical",
        });
    });
});

describe("case inputs the phase's services require (#1220)", () => {
    const CASE_ID = 77;
    const MISSING = Object.freeze([{
        phaseIndex:         1,
        serviceId:          "essay-reviewer",
        key:                "glossary",
        documentSchema:     "glossary/v2",
        analysisServiceIds: ["glossary-maker"],
        status:             "pending",
    }]);
    const AT_ONE = { ...START, expectedPhaseNumber: 1 };
    const atPhaseOne = (overrides = {}) => ({
        session:            { id: SESSION, creator: TEACHER, status: 2, current_stage: 401 },
        currentPhaseNumber: 1,
        caseId:             CASE_ID,
        ...overrides,
    });

    function recordingCheck(missing) {
        const requests = [];
        return {
            requests,
            check: async (request) => {
                requests.push(request);
                return { missing: [...missing] };
            },
        };
    }

    it("refuses a phase whose services miss a case input, telling which", async () => {
        const database = makeDatabase(atPhaseOne());
        const { requests, check } = recordingCheck(MISSING);
        const { starter, hooks } = makeStarter(database, { checkCaseInputs: check });

        const result = await starter.startNextPhase(AT_ONE);

        assert.deepEqual(result, { status: "missing_case_inputs", phaseNumber: 2, missing: MISSING });
        assert.deepEqual(requests, [{
            design: SD_DESIGN, caseId: CASE_ID, phaseIndex: 1, sessionId: SESSION,
        }]);
        const names = database.names();
        assert.equal(names.at(-1), "ROLLBACK");
        assert.equal(names.some(name => /^(INSERT|DELETE|TRANSITION|MARK)/u.test(name)), false);
        assert.deepEqual(hooks, []);
    });

    it("starts a phase whose case inputs are all provided", async () => {
        const database = makeDatabase(atPhaseOne());
        const { check } = recordingCheck([]);
        const result = await makeStarter(database, { checkCaseInputs: check }).starter
            .startNextPhase(AT_ONE);

        assert.equal(result.status, "started");
    });

    it("checks after the design's own problems, which come first", async () => {
        const design = designV2([designPhase(PHASE_KEYS[0], {
            mode: "team", grouping_algorithm: "alphabetical", stdntAmount: 3,
        })]);
        const { requests, check } = recordingCheck(MISSING);
        const result = await makeStarter(makeDatabase({ design }), { checkCaseInputs: check })
            .starter.startNextPhase(START);

        assert.equal(result.status, "invalid_design");
        assert.deepEqual(requests, []);
    });

    it("keeps a deadline's claim when the deadline's start is refused", async () => {
        const database = makeDatabase(atPhaseOne({
            session: {
                id: SESSION, creator: TEACHER, status: 2, current_stage: 401, time_mode: "hard",
            },
            deadlineDue: true,
        }));
        const { check } = recordingCheck(MISSING);
        const result = await makeStarter(database, { checkCaseInputs: check }).starter
            .startNextPhase({ ...AT_ONE, trigger: "deadline" });

        assert.equal(result.status, "missing_case_inputs");
        assert.equal(database.names().at(-1), "COMMIT");
        assert.equal(database.names().includes("INSERT_PHASE"), false);
    });

    it("reads nothing by default for a phase without services", async () => {
        const result = await makeStarter(makeDatabase(atPhaseOne())).starter.startNextPhase(AT_ONE);
        assert.equal(result.status, "started");
    });

    it("checks by default under the session's pinned policy version", async () => {
        const calls = [];
        const registry = {
            initialize:              async () => calls.push("initialize"),
            getSessionPolicyVersion: async (sessionId) => {
                calls.push(["session policy", sessionId]);
                return { id: 9 };
            },
            usableServiceIds: async (ids, { policyVersion }) => {
                calls.push(["usable", ids, policyVersion]);
                return ids;
            },
            getServiceInstanceConfiguration: async () => ({
                available:                true,
                fields:                   [],
                sessionInputDeclarations: {
                    glossary: {
                        source:       { kind: "case_analysis", documentSchema: "glossary/v2", pointer: "", requireReviewed: false },
                        requiredWhen: null,
                    },
                    topics: {
                        source:       { kind: "case_analysis", documentSchema: "topics/v1", pointer: "", requireReviewed: false },
                        requiredWhen: [{ field: "mode", in: ["coverage"] }],
                    },
                },
            }),
            getCaseAnalysisProducerIds: documentSchema => [`${documentSchema}-maker`],
        };
        const design = {
            phases: [{}, {
                externalServices: {
                    enabledServiceIds: ["essay-reviewer"],
                    configurations:    { "essay-reviewer": { mode: "coverage" } },
                },
            }],
        };

        const result = await checkPhaseCaseInputs(
            { design, caseId: CASE_ID, phaseIndex: 1, sessionId: SESSION },
            { registry, deps: { getCaseAnalysis: async () => null } }
        );

        assert.deepEqual(result.missing.map(entry => [entry.key, entry.status]),
            [["topics", "absent"]], "the optional glossary is never missing");
        assert.deepEqual(calls, [
            "initialize",
            ["session policy", SESSION],
            ["usable", ["essay-reviewer"], { id: 9 }],
        ]);
    });
});

describe("failures", () => {
    it("after the items roll everything back and announce nothing", async () => {
        const database = makeDatabase({
            session:            { id: SESSION, creator: TEACHER, status: 2, current_stage: 401 },
            currentPhaseNumber: 1,
            students:           [41, 42],
            failOn:             "INSERT_TEAM_MEMBERS",
        });
        const { starter, hooks } = makeStarter(database);

        await assert.rejects(starter.startNextPhase({ ...START, expectedPhaseNumber: 1 }),
            /INSERT_TEAM_MEMBERS/u);

        const names = database.names();
        assert.ok(names.indexOf("INSERT_ITEM_INSTANCES")
            < names.indexOf("INSERT_TEAM_MEMBERS"));
        assert.equal(names.at(-1), "ROLLBACK");
        assert.equal(names.includes("COMMIT"), false);
        assert.equal(names.includes("INVALIDATE"), false);
        assert.deepEqual(hooks, []);
        assert.equal(database.client.released, true);
    });

    it("after the commit are logged and never undo the phase", async () => {
        const database = makeDatabase();
        const { starter, hooks, errors } = makeStarter(database, {
            failing: { invalidate: true, notify: true, hooks: true },
        });

        const result = await starter.startNextPhase(START);
        await result.hooks;

        assert.equal(result.status, "started");
        assert.ok(database.names().indexOf("COMMIT") < database.names().indexOf("INVALIDATE"));
        assert.deepEqual(hooks.map(hook => hook.hookName), ["phase-started", "activity-started"]);
        assert.equal(errors.length, 4);
    });
});

describe("the phase clock (epic #1105)", () => {
    const TIMED_DESIGN = designV2([
        { ...SD_DESIGN.phases[0], durationMinutes: 5 },
        { ...SD_DESIGN.phases[0], key: designKey(4), durationMinutes: 10 },
    ]);
    const atPhaseOne = (timeMode, overrides = {}) => ({
        session: {
            id: SESSION, creator: TEACHER, status: 2, current_stage: 401, time_mode: timeMode,
        },
        currentPhaseNumber: 1,
        design:             TIMED_DESIGN,
        ...overrides,
    });
    const AT_ONE = { ...START, expectedPhaseNumber: 1 };
    const insertedClock = database => database.find("INSERT_PHASE").params.slice(7);

    it("gives a timed phase its duration in an activity with a time mode", async () => {
        for (const timeMode of ["soft", "hard"]) {
            const database = makeDatabase(atPhaseOne(timeMode));
            const result = await makeStarter(database).starter.startNextPhase(AT_ONE);

            assert.equal(result.status, "started");
            assert.equal(result.trigger, "teacher");
            assert.deepEqual(insertedClock(database), ["teacher", 600], timeMode);
        }
    });

    it("gives no phase a duration in an activity without a time mode", async () => {
        const database = makeDatabase(atPhaseOne("none"));
        await makeStarter(database).starter.startNextPhase(AT_ONE);

        assert.deepEqual(insertedClock(database), ["teacher", null]);
    });

    it("marks no deadline handled when the first phase starts", async () => {
        const database = makeDatabase({ design: TIMED_DESIGN });
        await makeStarter(database).starter.startNextPhase(START);

        assert.equal(database.names().includes("MARK_DEADLINE_HANDLED"), false);
    });

    it("refuses an unknown trigger before opening a transaction", async () => {
        const database = makeDatabase();
        await assert.rejects(
            makeStarter(database).starter.startNextPhase({ ...START, trigger: "timer" }),
            TypeError
        );
        assert.deepEqual(database.log, []);
    });

    describe("a start by the deadline", () => {
        const BY_DEADLINE = { ...AT_ONE, trigger: "deadline" };

        it("claims the passed deadline and starts the next phase", async () => {
            const database = makeDatabase(atPhaseOne("hard", { deadlineDue: true }));
            const { starter, hooks } = makeStarter(database);

            const result = await starter.startNextPhase(BY_DEADLINE);
            await result.hooks;

            assert.equal(result.status, "started");
            assert.equal(result.trigger, "deadline");
            assert.deepEqual(result.phase, { id: NEW_PHASE_ID, number: 2 });
            assert.deepEqual(database.names(), [
                "BEGIN",
                "LOCK_TEACHER",
                "LOCK_SESSION",
                "PHASE_NUMBER",
                "CLAIM_DUE_DEADLINE",
                "ACTIVITY_DESIGN",
                "LEFTOVER_PHASES",
                "INSERT_PHASE",
                "INSERT_ITEM_INSTANCES",
                "TRANSITION_SESSION",
                "COMMIT",
                "INVALIDATE",
                "NOTIFY",
            ]);
            assert.deepEqual(database.find("CLAIM_DUE_DEADLINE").params, [401]);
            assert.deepEqual(insertedClock(database), ["deadline", 600]);
            assert.deepEqual(database.find("NOTIFY").params,
                [SESSION, { phaseId: NEW_PHASE_ID, phaseNumber: 2, reason: "deadline" }]);
            assert.deepEqual(hooks.map(hook => hook.hookName), ["phase-ended", "phase-started"]);
        });

        async function notDue(databaseOptions, request = BY_DEADLINE) {
            const database = makeDatabase(databaseOptions);
            const { starter, hooks } = makeStarter(database);
            const result = await starter.startNextPhase(request);
            assert.equal(database.names().at(-1), "ROLLBACK");
            assert.equal(database.names().some(name => /^(INSERT|TRANSITION|MARK)/u.test(name)),
                false);
            assert.deepEqual(hooks, []);
            return { result, names: database.names() };
        }

        it("is not due in an activity whose time mode is not hard", async () => {
            for (const timeMode of ["soft", "none"]) {
                const { result, names } = await notDue(atPhaseOne(timeMode, { deadlineDue: true }));
                assert.deepEqual(result, { status: "not_due", currentPhaseNumber: 1 });
                assert.equal(names.includes("CLAIM_DUE_DEADLINE"), false);
            }
        });

        it("is not due when the deadline has not passed or was handled", async () => {
            const { result, names } = await notDue(atPhaseOne("hard", { deadlineDue: false }));
            assert.deepEqual(result, { status: "not_due", currentPhaseNumber: 1 });
            assert.deepEqual(names.slice(-2), ["CLAIM_DUE_DEADLINE", "ROLLBACK"]);
        });

        it("is not due before the first phase, which has no deadline", async () => {
            const { result, names } = await notDue({
                session: {
                    id:            SESSION,
                    creator:       TEACHER,
                    status:        1,
                    current_stage: null,
                    time_mode:     "hard",
                },
                design: TIMED_DESIGN,
            }, { ...START, trigger: "deadline" });
            assert.deepEqual(result, { status: "not_due", currentPhaseNumber: 0 });
            assert.equal(names.includes("CLAIM_DUE_DEADLINE"), false);
        });

        it("is stale, without claiming, once the activity moved on", async () => {
            const { result, names } = await notDue(atPhaseOne("hard", {
                deadlineDue:        true,
                currentPhaseNumber: 2,
            }));
            assert.deepEqual(result, { status: "stale", currentPhaseNumber: 2 });
            assert.equal(names.includes("CLAIM_DUE_DEADLINE"), false);
        });

        it("keeps the deadline handled when no next phase exists or can start", async () => {
            const lastPhase = atPhaseOne("hard", {
                deadlineDue: true,
                design:      { ...TIMED_DESIGN, phases: [TIMED_DESIGN.phases[0]] },
            });
            const broken = atPhaseOne("hard", {
                deadlineDue: true,
                design:      {
                    ...TIMED_DESIGN,
                    phases: [
                        TIMED_DESIGN.phases[0],
                        designPhase(designKey(4), { mode: "team", grouping_algorithm: "x" }),
                    ],
                },
            });
            const cases = [
                [lastPhase, { status: "no_next_phase", currentPhaseNumber: 1 }],
                [broken,
                    { status: "invalid_design", problem: "Unsupported grouping algorithm: x" }],
                [atPhaseOne("hard", { deadlineDue: true, design: null }),
                    { status: "not_launched" }],
            ];
            for (const [databaseOptions, expected] of cases) {
                const database = makeDatabase(databaseOptions);
                const { starter, hooks } = makeStarter(database);

                assert.deepEqual(await starter.startNextPhase(BY_DEADLINE), expected);
                const names = database.names();
                assert.ok(names.includes("CLAIM_DUE_DEADLINE"));
                assert.equal(names.at(-1), "COMMIT", expected.status);
                assert.equal(names.some(name => /^(INSERT|TRANSITION|NOTIFY)/u.test(name)), false);
                assert.deepEqual(hooks, []);
            }
        });

        it("rolls the claim back when the start fails, so it can be tried again", async () => {
            const database = makeDatabase(atPhaseOne("hard", {
                deadlineDue: true,
                failOn:      "INSERT_ITEM_INSTANCES",
            }));
            await assert.rejects(makeStarter(database).starter.startNextPhase(BY_DEADLINE),
                /INSERT_ITEM_INSTANCES/u);
            assert.equal(database.names().at(-1), "ROLLBACK");
            assert.equal(database.names().includes("COMMIT"), false);
        });
    });
});

describe("phaseColumns", () => {
    it("takes the phase's settings from the v2 design, as the dashboard used to send them", () => {
        assert.deepEqual(phaseColumns(SD_DESIGN.phases, 1), {
            type:            "team",
            anon:            false,
            chat:            true,
            prevAns:         "[1]",
            grouping:        "2:random",
            durationSeconds: null,
        });
        assert.deepEqual(phaseColumns([{ mode: "individual" }], 0), {
            type:            "individual",
            anon:            false,
            chat:            false,
            prevAns:         "[]",
            grouping:        null,
            durationSeconds: null,
        });
    });

    it("gives the phase's duration in seconds only in an activity with a time mode", () => {
        const timed = [{ mode: "individual", durationMinutes: 10 }];
        assert.equal(phaseColumns(timed, 0, "soft").durationSeconds, 600);
        assert.equal(phaseColumns(timed, 0, "hard").durationSeconds, 600);
        assert.equal(phaseColumns([{ mode: "individual", durationMinutes: 180 }], 0, "hard")
            .durationSeconds, 10800);
        assert.equal(phaseColumns(timed, 0, "none").durationSeconds, null);
        assert.equal(phaseColumns(timed, 0).durationSeconds, null, "no time mode is 'none'");
        assert.equal(phaseColumns([{ mode: "individual" }], 0, "hard").durationSeconds, null);
    });

    it("gives no duration for one the design should not hold", () => {
        for (const durationMinutes of [0, -5, 1.5, "10", 181, null]) {
            assert.equal(phaseColumns([{ mode: "individual", durationMinutes }], 0, "hard")
                .durationSeconds, null, `durationMinutes ${JSON.stringify(durationMinutes)}`);
        }
    });
});

describe("previousPhaseNumbers", () => {
    it("resolves the phase keys of prevPhasesResponse to phase numbers, in the design's order", () => {
        assert.deepEqual(previousPhaseNumbers(SD_DESIGN.phases, 0), []);
        assert.deepEqual(previousPhaseNumbers(SD_DESIGN.phases, 1), [1]);
        assert.deepEqual(previousPhaseNumbers(SD_DESIGN.phases, 2), [1, 2]);
    });

    it("leaves out keys of no earlier phase, and reads a phase without the field as none", () => {
        const phases = [
            designPhase(designKey(1)),
            designPhase(designKey(2), {
                prevPhasesResponse: [designKey(9), designKey(3), designKey(2), designKey(1)],
            }),
            designPhase(designKey(3)),
        ];
        assert.deepEqual(previousPhaseNumbers(phases, 1), [1]);
        assert.deepEqual(previousPhaseNumbers([{ mode: "individual" }], 0), []);
        assert.deepEqual(previousPhaseNumbers([], 0), []);
    });
});

describe("phaseDesignProblem", () => {
    const registry = getItemTypeRegistry();

    it("accepts the phases of a v2 design whose items are of available types", () => {
        for (const phase of SD_DESIGN.phases) {
            assert.equal(phaseDesignProblem(phase, registry), null);
        }
        assert.equal(phaseDesignProblem(designPhase(designKey(1)), registry), null,
            "a phase without items, which launch refuses, is not refused again");
    });

    it("names what makes a phase impossible to start", () => {
        const phase = fields => designPhase(designKey(1), fields);
        assert.equal(phaseDesignProblem(undefined, registry), "The design's phase has no mode.");
        assert.equal(phaseDesignProblem(phase({ mode: "" }), registry),
            "The design's phase has no mode.");
        assert.equal(phaseDesignProblem(phase({ items: undefined }), registry),
            "The design's phase has no items.");
        assert.equal(phaseDesignProblem(phase({ items: [rankableListItem(designKey(2))] }), registry),
            "Item 1 of the phase has a type that is not available: \"rankable-list\"");
        assert.equal(phaseDesignProblem(phase({ items: [{ key: designKey(2), type: "essay" }] }),
            registry), "Item 1 of the phase has a type that is not available: \"essay\"");
        const sizeless = phase({ mode: "team", grouping_algorithm: "random", stdntAmount: 0 });
        assert.equal(phaseDesignProblem(sizeless, registry),
            "The design's team phase has no valid group size.");
        assert.equal(phaseDesignProblem(phase({ mode: "team", grouping_algorithm: null }), registry),
            "Unsupported grouping algorithm: null");
    });
});
