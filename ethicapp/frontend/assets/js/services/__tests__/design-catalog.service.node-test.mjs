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

describe("DesignCatalogService.updateDesign", () => {
    it("sends a PATCH and resolves the saved revision when the design is saved", async () => {
        const { service, requests } = createService(async () => ({
            data: { status: "ok", contentRevision: 6 },
        }));

        const document = { schemaVersion: "ethicapp-design/v2", title: "D", phases: [] };
        const saved = await service.updateDesign(5, document,
            { caseId: 3, languageCode: "es_CL", tags: [{ id: 9 }] });

        assert.deepEqual(saved, { saved: true, contentRevision: 6 });
        assert.equal(requests[0].url, "/designs/5");
        assert.equal(requests[0].method, "PATCH");
        // The document as `design`, the column fields beside it (#1326).
        assert.deepEqual(requests[0].data, {
            design:       document,
            caseId:       3,
            languageCode: "es_CL",
            tagIds:       [9],
        });
    });

    it("sends the loaded content revision when it has one (#1438)", async () => {
        const { service, requests } = createService(async () => ({ data: { status: "ok" } }));
        const document = { schemaVersion: "ethicapp-design/v2", title: "D", phases: [] };

        const saved = await service.updateDesign(5, document, {}, { expectedContentRevision: 4 });
        await service.updateDesign(5, document, {}, { expectedContentRevision: null });

        assert.deepEqual(saved, { saved: true, contentRevision: null }, "an answer without one");
        assert.equal(requests[0].data.expectedContentRevision, 4);
        assert.equal(Object.hasOwn(requests[1].data, "expectedContentRevision"), false,
            "an unknown revision is left out");
    });

    it("rejects with the HTTP error when the save is refused (#730)", async () => {
        const rejection = { status: 409, data: { status: "err", code: "DESIGN_LOCKED" } };
        const { service } = createService(async () => { throw rejection; });
        const originalError = console.error;
        console.error = () => {};

        try {
            await assert.rejects(service.updateDesign(5, {}), (error) => error === rejection);
        } finally {
            console.error = originalError;
        }
    });

    it("rejects when the API answers without ok", async () => {
        const { service } = createService(async () => ({ data: { status: "err" } }));
        const originalError = console.error;
        console.error = () => {};

        try {
            await assert.rejects(service.updateDesign(5, {}), /Failed to update design/u);
        } finally {
            console.error = originalError;
        }
    });
});

describe("DesignCatalogService.getDesignDetail (#1329)", () => {
    function serviceAnswering(answer) {
        const urls = [];
        const $http = async () => ({ data: { status: "ok" } });
        $http.get = async (url) => {
            urls.push(url);
            return answer();
        };
        const $rootScope = { $broadcast() {}, $emit() {}, $applyAsync(fn) { fn?.(); } };
        return { service: DesignCatalogService($rootScope, $http), urls };
    }

    it("resolves the design with its stored completeness errors", async () => {
        const result = {
            design:             { schemaVersion: "ethicapp-design/v2", title: "D", phases: [] },
            id:                 5,
            complete:           false,
            completenessErrors: [{ code: "no-phases", path: "/phases" }],
        };
        const { service, urls } = serviceAnswering(async () => ({ data: { status: "ok", result } }));

        assert.equal(await service.getDesignDetail(5), result);
        assert.deepEqual(urls, ["/designs/5"]);
    });

    it("rejects with the HTTP error, or when the answer has no design", async () => {
        const rejection = { status: 404, data: { status: "err" } };
        const refused = serviceAnswering(async () => {
            throw rejection;
        });
        await assert.rejects(refused.service.getDesignDetail(5), error => error === rejection);

        const malformed = serviceAnswering(async () => ({ data: { status: "ok" } }));
        await assert.rejects(malformed.service.getDesignDetail(5), /Unexpected design response/u);
    });
});

describe("DesignCatalogService.createDesign", () => {
    function createPostService(postOutcome) {
        const posts = [];
        const $http = async () => ({ data: { status: "ok" } });
        $http.get = async () => ({ data: { status: "ok", result: [] } });
        $http.post = async (url, body) => {
            posts.push({ url, body });
            return postOutcome();
        };
        const $rootScope = { $broadcast() {}, $emit() {}, $applyAsync(fn) { fn?.(); } };

        return { service: DesignCatalogService($rootScope, $http), posts };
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

    it("posts the design with its case and resolves the new id", async () => {
        const { service, posts } = createPostService(async () => ({
            data: { status: "ok", id: 31 },
        }));

        const document = { schemaVersion: "ethicapp-design/v2", title: "D", phases: [] };
        const tags = [{ id: 9 }];
        const designId = await service.createDesign(document, { caseId: 3, languageCode: "es_CL", tags });

        assert.equal(designId, 31);
        assert.equal(posts[0].url, "/designs");
        assert.deepEqual(posts[0].body, {
            design:       document,
            caseId:       3,
            languageCode: "es_CL",
            tagIds:       [9],
        });
        // Listed as GET /designs lists it: the document beside the row (#1326).
        assert.deepEqual(service.designs[0], {
            design:       document,
            id:           31,
            caseId:       3,
            languageCode: "es_CL",
            tags,
            public:       false,
            visibility:   "private",
            inUse:        false,
            archived:     false,
            userOwned:    true,
        });
    });

    it("rejects with the HTTP error when the case is refused (#924)", async () => {
        const rejection = { status: 404, data: { status: "err", code: "CASE_NOT_AVAILABLE" } };
        const { service } = createPostService(async () => { throw rejection; });

        await quietly(() => assert.rejects(service.createDesign({}, { caseId: 43 }),
            (error) => error === rejection));
        assert.deepEqual(service.designs, []);
    });

    it("rejects when the API answers without ok", async () => {
        const { service } = createPostService(async () => ({ data: { status: "err" } }));

        await quietly(() => assert.rejects(service.createDesign({}), /Failed to create design/u));
    });
});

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

describe("DesignCatalogService.deleteDesign", () => {
    async function quietly(action) {
        const originalError = console.error;
        console.error = () => {};
        try {
            return await action();
        } finally {
            console.error = originalError;
        }
    }

    it("sends a DELETE and resolves true when the design is deleted", async () => {
        const { service, requests } = createService(async () => ({ data: { status: "ok" } }));

        const deleted = await service.deleteDesign(5);

        assert.equal(deleted, true);
        assert.equal(requests[0].url, "/designs/5");
        assert.equal(requests[0].method, "DELETE");
    });

    it("rejects with the HTTP error when an activity uses the design (#963)", async () => {
        const rejection = { status: 409, data: { status: "err", code: "DESIGN_IN_USE" } };
        const { service } = createService(async () => { throw rejection; });

        await quietly(() => assert.rejects(service.deleteDesign(5),
            (error) => error === rejection));
    });

    it("rejects when the API answers without ok", async () => {
        const { service } = createService(async () => ({ data: { status: "err" } }));

        await quietly(() => assert.rejects(service.deleteDesign(5), /Failed to delete design/u));
    });
});

describe("DesignCatalogService.duplicateDesign", () => {
    it("resolves with the copy's id, so the Designs page can open it (#975)", async () => {
        const { service, requests } = createService(async () => ({ data: { status: "ok", id: 42 } }));

        const copyId = await service.duplicateDesign(7);

        assert.equal(copyId, 42);
        assert.equal(requests[0].url, "/designs/7/duplicate");
        assert.equal(requests[0].method, "POST");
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

describe("DesignCatalogService.checkCaseInputs (#1220)", () => {
    function createCheckService(postOutcome) {
        const posts = [];
        const $http = async () => ({ data: { status: "ok" } });
        $http.get = async () => ({ data: { status: "ok", result: [] } });
        $http.post = async (url, data) => {
            posts.push({ url, data });
            return postOutcome();
        };
        const $rootScope = { $broadcast() {}, $emit() {}, $applyAsync(fn) { fn?.(); } };
        return { service: DesignCatalogService($rootScope, $http), posts };
    }

    it("asks the validator about the design as edited, with its case", async () => {
        const result = { inputs: [], missing: [], unchecked: [] };
        const { service, posts } = createCheckService(async () => ({ data: { status: "ok", result } }));
        const design = { phases: [] };

        assert.deepEqual(await service.checkCaseInputs(5, design, 3), result);
        assert.deepEqual(posts, [{
            url:  "/designs/case-inputs",
            data: { design, caseId: 3, designId: 5 },
        }]);
    });

    it("sends no case or design id when there are none", async () => {
        const { service, posts } = createCheckService(async () => ({
            data: { status: "ok", result: { inputs: [], missing: [], unchecked: [] } },
        }));

        await service.checkCaseInputs(0, { phases: [] });

        assert.deepEqual(posts[0].data, { design: { phases: [] }, caseId: null, designId: null });
    });

    it("rejects an unexpected answer", async () => {
        const { service } = createCheckService(async () => ({ data: { status: "err" } }));
        await assert.rejects(service.checkCaseInputs(5, {}), /Unexpected case inputs response/u);
    });
});
