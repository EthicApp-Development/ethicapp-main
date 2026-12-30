import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DesignCatalogService } from "../design-catalog.service.js";

function createService(patchOutcome) {
    const requests = [];
    const $http = async (config) => {
        requests.push(config);
        return patchOutcome();
    };
    $http.get = async () => ({ data: { status: "ok", result: [] } });
    const $rootScope = { $broadcast() {}, $emit() {}, $applyAsync(fn) { fn?.(); } };

    return { service: DesignCatalogService($rootScope, $http), requests };
}

describe("DesignCatalogService.markDesignInUse (#1380)", () => {
    it("marks a listed design in use once, and leaves other designs alone", () => {
        const { service } = createService(async () => ({ data: { status: "ok" } }));
        service.designs = [{ id: 4, inUse: false }, { id: 5, inUse: false }];

        service.markDesignInUse(4);
        service.markDesignInUse(4);
        service.markDesignInUse(99);

        assert.deepEqual(service.designs, [{ id: 4, inUse: true }, { id: 5, inUse: false }]);
    });
});

describe("DesignCatalogService.getDesignAiServices", () => {
    function createGetService(getOutcome) {
        const gets = [];
        const $http = async () => ({ data: { status: "ok" } });
        $http.get = async (url) => {
            gets.push(url);
            return getOutcome();
        };
        const $rootScope = { $broadcast() {}, $emit() {}, $applyAsync(fn) { fn?.(); } };

        return { service: DesignCatalogService($rootScope, $http), gets };
    }

    it("resolves the design's services by phase (#969)", async () => {
        const services = [{ phaseNumber: 1, serviceId: "polyadic-bridge", canRun: false }];
        const { service, gets } = createGetService(async () => ({
            data: { status: "ok", services },
        }));

        assert.deepEqual(await service.getDesignAiServices(5), services);
        assert.deepEqual(gets, ["/designs/5/ai-services"]);
    });

    it("rejects with the HTTP error when the design cannot be launched", async () => {
        const rejection = { status: 404, data: { error: "Design not found." } };
        const { service } = createGetService(async () => { throw rejection; });

        await assert.rejects(service.getDesignAiServices(5), (error) => error === rejection);
    });

    it("rejects when the API answers without a list", async () => {
        const { service } = createGetService(async () => ({ data: { status: "ok" } }));

        await assert.rejects(service.getDesignAiServices(5), /Unexpected response format/u);
    });
});

describe("DesignCatalogService.loadDesigns", () => {
    function serviceAnswering(get) {
        const $http = async () => ({ data: { status: "ok" } });
        $http.get = get;
        const $rootScope = { $broadcast() {}, $emit() {}, $applyAsync(fn) { fn?.(); } };
        return DesignCatalogService($rootScope, $http);
    }

    async function quietly(action) {
        const originalError = console.error;
        console.error = () => {};
        try {
            return await action();
        } finally {
            console.error = originalError;
        }
    }

    it("resolves true and keeps the designs when the list loads (#1053)", async () => {
        const service = serviceAnswering(async () => ({
            data: { status: "ok", result: [{ id: 3 }] },
        }));

        assert.equal(await service.loadDesigns(), true);
        assert.deepEqual(service.designs, [{ id: 3 }]);
        assert.equal(service.hasLoadedDesigns, true);
    });

    it("resolves false, keeping the designs it had, when the request fails", async () => {
        let fail = false;
        const service = serviceAnswering(async () => {
            if (fail) {
                throw { status: 500 };
            }
            return { data: { status: "ok", result: [{ id: 3 }] } };
        });
        await service.loadDesigns();
        fail = true;

        assert.equal(await quietly(() => service.loadDesigns()), false);
        assert.deepEqual(service.designs, [{ id: 3 }]);
    });

    it("resolves false when the API answers without ok", async () => {
        const service = serviceAnswering(async () => ({ data: { status: "err" } }));

        assert.equal(await quietly(() => service.loadDesigns()), false);
        assert.equal(service.hasLoadedDesigns, false);
    });
});

