// GET /activities/:session_id/launch-notice (#1524, epic #1502): role P
// first, then the activity owner check, then the launch read, and the notice
// that POST /activities answers, computed again by servicesNotRunningAtLaunch
// over listServicesNotRunning. The owner check and the database are fakes; the
// registry is a fake with the contract listServicesNotRunning uses.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createLaunchNoticeRouter } from "../launch-notice.js";
import {
    ACTIVITY_LAUNCH_NOTICE_SQL,
    listServicesNotRunning,
    readActivityLaunch,
} from "../../../helpers/ai-service-launch-notice.js";
import { requestRouter } from "../../__tests__/fake-pg-pool.mjs";

const OWNER = Object.freeze({ uid: 5, role: "P" });
const STUDENT = Object.freeze({ uid: 9, role: "A" });

const TRANSLATIONS = Object.freeze({ es: { label: "Revisor" }, en: { label: "Reviewer" } });

// Phase 1 enables a service the pinned version allows and one it does not;
// phase 2 enables one this installation does not register.
const DESIGN = Object.freeze({
    phases: [
        { externalServices: { enabledServiceIds: ["svc-allowed", "svc-disallowed"] } },
        { externalServices: { enabledServiceIds: ["svc-unregistered"] } },
    ],
});

const LAUNCH = Object.freeze({ design: DESIGN, policyVersionId: 3, aiServicesEnabled: true });

// The registry calls listServicesNotRunning makes: under version 3 only
// svc-allowed runs.
function fakeRegistry({ fail = false } = {}) {
    const calls = [];
    const registry = {
        async initialize() {
            if (fail) {
                throw new Error("registry down");
            }
        },
        async getPolicyVersion(id) {
            calls.push(`version:${id}`);
            return { id, allowedServiceIds: ["polyadic-agent"] };
        },
        async effectiveServiceIds(serviceIds) {
            return serviceIds.filter(serviceId => serviceId === "svc-allowed");
        },
        async getServiceUiTranslations(serviceId) {
            return serviceId === "svc-disallowed" ? TRANSLATIONS : null;
        },
    };
    return { registry, calls };
}

function setup({ owns = true, launch = LAUNCH, failRegistry = false, failRead = false } = {}) {
    const calls = { owner: [], launch: [] };
    const errors = [];
    const { registry, calls: registryCalls } = fakeRegistry({ fail: failRegistry });
    const router = createLaunchNoticeRouter({
        requireOwner: async (req, res, sessionId) => {
            calls.owner.push(sessionId);
            if (!owns) {
                res.status(404).json({ error: "Session not found." });
                return null;
            }
            return { sessionId: Number(sessionId) };
        },
        readLaunch: async (sessionId) => {
            calls.launch.push(sessionId);
            if (failRead) {
                throw new Error("database down");
            }
            return launch;
        },
        list:   request => listServicesNotRunning(request, { registry }),
        logger: { error: (...args) => errors.push(args) },
    });
    return { calls, errors, registryCalls, router };
}

const read = (router, session, path = "/activities/10/launch-notice") =>
    requestRouter(router, { path, session });

describe("GET /activities/:session_id/launch-notice", () => {
    it("lists the services that will not run, in design order, for the activity's teacher", async () => {
        const { calls, registryCalls, router } = setup();

        const { status, body } = await read(router, OWNER);

        assert.equal(status, 200);
        assert.deepEqual(body, {
            servicesNotRunning: [
                { id: "svc-disallowed", ui: { translations: TRANSLATIONS } },
                { id: "svc-unregistered", ui: { translations: null } },
            ],
        });
        assert.deepEqual(calls.owner, ["10"]);
        assert.deepEqual(calls.launch, [10]);
        assert.deepEqual(registryCalls, ["version:3"], "the version the launch pinned");
    });

    it("answers an empty list for an activity launched with its AI services off", async () => {
        const { registryCalls, router } = setup({ launch: { ...LAUNCH, aiServicesEnabled: false } });

        const { status, body } = await read(router, OWNER);

        assert.equal(status, 200);
        assert.deepEqual(body, { servicesNotRunning: [] });
        assert.deepEqual(registryCalls, []);
    });

    it("answers an empty list, and logs, when the registry fails", async () => {
        const { errors, router } = setup({ failRegistry: true });

        const { status, body } = await read(router, OWNER);

        assert.equal(status, 200);
        assert.deepEqual(body, { servicesNotRunning: [] });
        assert.equal(errors.length, 1);
        assert.match(errors[0][0], /Could not list the services that will not run/u);
    });

    it("answers another teacher's activity with the owner check's 404, reading nothing", async () => {
        const { calls, router } = setup({ owns: false });

        const { status, body } = await read(router, { uid: 6, role: "P" });

        assert.equal(status, 404);
        assert.deepEqual(body, { error: "Session not found." });
        assert.deepEqual(calls.launch, []);
    });

    it("refuses a student with 403 before any check", async () => {
        const { calls, router } = setup();

        const { status } = await read(router, STUDENT);

        assert.equal(status, 403);
        assert.deepEqual(calls.owner, []);
    });

    it("refuses a request without a session user with 401", async () => {
        const { calls, router } = setup();

        const { status } = await read(router, {});

        assert.equal(status, 401);
        assert.deepEqual(calls.owner, []);
    });

    it("answers a session without an activity with 404 ACTIVITY_NOT_FOUND", async () => {
        const { router } = setup({ launch: null });

        const { status, body } = await read(router, OWNER);

        assert.equal(status, 404);
        assert.equal(body.code, "ACTIVITY_NOT_FOUND");
    });

    it("answers a failed read with 500, and logs", async () => {
        const { errors, router } = setup({ failRead: true });

        const { status } = await read(router, OWNER);

        assert.equal(status, 500);
        assert.equal(errors.length, 1);
    });
});

describe("readActivityLaunch", () => {
    it("reads the activity's design, pinned version and AI services switch", async () => {
        const queries = [];
        const query = async ({ sql, sqlParams }) => {
            queries.push({ sql, count: sqlParams.length });
            return [{ design: DESIGN, ai_service_policy_version_id: "3", ai_services_enabled: false }];
        };

        assert.deepEqual(await readActivityLaunch(10, { query }), {
            design:            DESIGN,
            policyVersionId:   3,
            aiServicesEnabled: false,
        });
        assert.deepEqual(queries, [{ sql: ACTIVITY_LAUNCH_NOTICE_SQL, count: 1 }]);
        assert.match(ACTIVITY_LAUNCH_NOTICE_SQL, /a\.design_snapshot AS design/u);
        assert.match(ACTIVITY_LAUNCH_NOTICE_SQL, /INNER JOIN activity AS a/u);
    });

    it("keeps the services on unless the stored switch is false, and a missing pin as null", async () => {
        const query = async () => [{ design: null, ai_service_policy_version_id: null, ai_services_enabled: null }];

        assert.deepEqual(await readActivityLaunch(10, { query }), {
            design:            null,
            policyVersionId:   null,
            aiServicesEnabled: true,
        });
    });

    it("answers null for a session without an activity", async () => {
        assert.equal(await readActivityLaunch(10, { query: async () => [] }), null);
    });
});
