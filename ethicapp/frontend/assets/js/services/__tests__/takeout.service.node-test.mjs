import assert from "node:assert/strict";
import { File } from "node:buffer";
import { describe, it } from "node:test";

import { TakeoutService } from "../takeout.service.js";

function createService(handlers = {}) {
    const requests = [];
    const respond = method => async (url, body, config) => {
        requests.push({ method, url, body, config });
        const handler = handlers[method];
        if (!handler) {
            throw new Error(`Unexpected ${method} ${url}`);
        }
        return handler(url, body, config);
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

// The import of a package (#1466, epic #1460).
describe("TakeoutService.getLatestImport", () => {
    it("reads the latest import and the package size limit", async () => {
        const item = { id: "i-1", status: "processing" };
        const { service, requests } = createService({
            get: async () => ({ data: { import: item, maxBytes: 104857600 } }),
        });
        assert.deepEqual(await service.getLatestImport(), { import: item, maxBytes: 104857600 });
        assert.deepEqual(requests.map(({ method, url }) => [method, url]),
            [["get", "/takeout/imports/latest"]]);

        const none = createService({ get: async () => ({ data: { import: null, maxBytes: "x" } }) });
        assert.deepEqual(await none.service.getLatestImport(), { import: null, maxBytes: null });
    });

    it("rejects on errors and unexpected responses", async () => {
        const failing = createService({ get: async () => { throw { status: 401, data: { status: "expired" } }; } });
        await assert.rejects(failing.service.getLatestImport(), error => error.status === 401);

        const malformed = createService({ get: async () => ({ data: { request: null } }) });
        await assert.rejects(malformed.service.getLatestImport(),
            /Unexpected takeout import status response/u);
    });
});

describe("TakeoutService.uploadImport", () => {
    const file = new File(["PK"], "takeout.zip", { type: "application/zip" });

    it("sends the package as multipart with its upload progress", async () => {
        const created = { id: "i-2", status: "uploaded" };
        const { service, requests } = createService({
            post: async () => ({ status: 202, data: { import: created } }),
        });
        const events = [];
        assert.deepEqual(await service.uploadImport(file, { onProgress: event => events.push(event) }),
            created);

        const [{ method, url, body, config }] = requests;
        assert.deepEqual([method, url], ["post", "/takeout/imports"]);
        assert.ok(body instanceof globalThis.FormData);
        assert.deepEqual([...body.keys()], ["package"]);
        assert.equal(body.get("package").name, "takeout.zip");
        // The browser writes the multipart Content-Type with its boundary.
        assert.ok(Object.hasOwn(config.headers, "Content-Type"));
        assert.equal(config.headers["Content-Type"], undefined);
        assert.equal(config.transformRequest(body), body);

        config.uploadEventHandlers.progress({ loaded: 1, total: 2 });
        assert.deepEqual(events, [{ loaded: 1, total: 2 }]);
    });

    it("rejects with the HTTP response, and on an unexpected answer", async () => {
        const refused = createService({ post: async () => {
            throw { status: 409, data: { code: "IMPORT_IN_PROGRESS", import: { id: "i-1" } } };
        } });
        await assert.rejects(refused.service.uploadImport(file), error => error.status === 409);

        const malformed = createService({ post: async () => ({ data: {} }) });
        await assert.rejects(malformed.service.uploadImport(file),
            /Unexpected takeout import response/u);
    });
});
