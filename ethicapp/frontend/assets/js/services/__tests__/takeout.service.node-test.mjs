import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { TakeoutService } from "../takeout.service.js";

function createService(handlers = {}) {
    const requests = [];
    const respond = method => async (url, body) => {
        requests.push({ method, url, body });
        const handler = handlers[method];
        if (!handler) {
            throw new Error(`Unexpected ${method} ${url}`);
        }
        return handler(url, body);
    };
    const $http = { get: respond("get"), post: respond("post") };
    return { service: TakeoutService($http), requests };
}

const REQUEST = Object.freeze({ id: 7, status: "requested" });

describe("TakeoutService.getLatest", () => {
    it("reads the latest request, or null", async () => {
        const { service, requests } = createService({ get: async () => ({ data: { request: REQUEST } }) });
        assert.deepEqual(await service.getLatest(), REQUEST);
        assert.deepEqual(requests.map(({ method, url }) => [method, url]), [["get", "/takeout"]]);

        const empty = createService({ get: async () => ({ data: { request: null } }) });
        assert.equal(await empty.service.getLatest(), null);
    });

    it("rejects on errors and unexpected responses", async () => {
        const failing = createService({ get: async () => { throw { status: 500 }; } });
        await assert.rejects(failing.service.getLatest(), error => error.status === 500);

        const malformed = createService({ get: async () => ({ data: {} }) });
        await assert.rejects(malformed.service.getLatest(), /Unexpected takeout status response/u);
    });
});

describe("TakeoutService.requestPackage", () => {
    it("tells a new request from the one in progress", async () => {
        const created = createService({ post: async () => ({ data: { request: REQUEST, created: true } }) });
        assert.deepEqual(await created.service.requestPackage(), { outcome: "created", request: REQUEST });
        assert.deepEqual(created.requests.map(({ method, url }) => [method, url]), [["post", "/takeout"]]);

        const existing = createService({ post: async () => ({ data: { request: REQUEST, created: false } }) });
        assert.deepEqual(await existing.service.requestPackage(),
            { outcome: "in_progress", request: REQUEST });
    });

    it("resolves the impersonation refusal and rejects other failures", async () => {
        const refused = createService({ post: async () => {
            throw { status: 403, data: { code: "IMPERSONATION_NOT_ALLOWED" } };
        } });
        assert.deepEqual(await refused.service.requestPackage(),
            { outcome: "impersonation", request: null });

        const forbidden = createService({ post: async () => {
            throw { status: 403, data: { code: "CROSS_ORIGIN_REQUEST" } };
        } });
        await assert.rejects(forbidden.service.requestPackage(), error => error.status === 403);

        const failing = createService({ post: async () => {
            throw { status: 500, data: { code: "INTERNAL_ERROR" } };
        } });
        await assert.rejects(failing.service.requestPackage(), error => error.status === 500);
    });
});

describe("TakeoutService.downloadUrl", () => {
    it("links to the package's download", () => {
        assert.equal(createService().service.downloadUrl(7), "/takeout/7/download");
    });
});
