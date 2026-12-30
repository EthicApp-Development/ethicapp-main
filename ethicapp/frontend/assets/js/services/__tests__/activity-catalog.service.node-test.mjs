// ActivityCatalogService: archiving and the list. The launch is the React
// launch wizard's (activitiesApi.launch, #1581).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ActivityCatalogService } from "../activity-catalog.service.js";

// The service over a fake $http that answers each URL from `responses`.
function createService(responses) {
    const requests = [];
    const $http = async (request) => {
        requests.push(request);
        const next = responses[request.url];
        if (next instanceof Error) {
            throw next;
        }
        return next;
    };
    return { service: ActivityCatalogService($http), requests };
}

// ActivityCatalogService.setArchived (#1048, epic #1046): the explicit archive
// route, and the cached activity updated from its answer.
describe("ActivityCatalogService.setArchived", () => {
    function createArchiveService(respond) {
        const requests = [];
        const $http = async (request) => {
            requests.push(request);
            return respond(request);
        };
        const service = ActivityCatalogService($http);
        service.activities = [
            { sessionId: 41, archived: false },
            { sessionId: 42, archived: true },
        ];
        return { service, requests };
    }

    const answerAsked = request => ({
        data: { status: "ok", result: { id: 41, archived: request.data.archived } },
    });

    it("sends the flag it is asked for and caches the server's answer", async () => {
        const { service, requests } = createArchiveService(answerAsked);
        const updates = [];
        service.registerListener("onActivityCatalogUpdated", update => updates.push(update));

        assert.deepEqual(await service.setArchived(41, true), { id: 41, archived: true });
        assert.deepEqual(requests, [{
            method: "PATCH", url: "/activities/41/archive", data: { archived: true },
        }]);
        assert.equal(service.getActivities()[0].archived, true);
        assert.equal(updates.length, 1);
    });

    it("restores an activity, whatever form its session id has", async () => {
        const { service, requests } = createArchiveService(() => ({
            data: { status: "ok", result: { id: 42, archived: false } },
        }));

        await service.setArchived("42", false);

        assert.deepEqual(requests[0].data, { archived: false });
        assert.equal(service.getActivities()[1].archived, false);
    });

    it("leaves the flag as asked when the same request is sent twice", async () => {
        const { service } = createArchiveService(answerAsked);

        await service.setArchived(41, true);
        await service.setArchived(41, true);

        assert.equal(service.getActivities()[0].archived, true);
    });

    it("rejects with the server's refusal and leaves the cache as it was", async () => {
        const refusal = Object.assign(new Error("409"), {
            status: 409, data: { status: "err", code: "ACTIVITY_NOT_FINISHED" },
        });
        const { service } = createArchiveService(() => {
            throw refusal;
        });

        await assert.rejects(service.setArchived(41, true), refusal);
        assert.equal(service.getActivities()[0].archived, false);
    });
});

describe("ActivityCatalogService.loadActivities (#1055)", () => {
    const ROW = Object.freeze({
        sessionId: 41, designId: 7, designTitle: "Privacidad", caseId: null, caseTitle: null,
    });

    it("keeps the activities as GET /activities sends them", async () => {
        const { service, requests } = createService({
            "/activities": { data: { status: "ok", activities: [{ ...ROW }] } },
        });
        const updates = [];
        service.registerListener("onActivityCatalogUpdated", update => updates.push(update));

        assert.deepEqual(await service.loadActivities(), [ROW]);
        assert.deepEqual(requests.map(request => [request.method, request.url]),
            [["GET", "/activities"]]);
        assert.equal(Object.hasOwn(service.getActivities()[0], "title"), false,
            "no title copied from a design document");
        assert.equal(updates.length, 1);
    });

    it("answers an empty list when the request fails", async () => {
        const { service } = createService({ "/activities": new Error("500") });
        const errors = console.error;
        console.error = () => {};
        try {
            assert.deepEqual(await service.loadActivities(), []);
        } finally {
            console.error = errors;
        }
    });
});
