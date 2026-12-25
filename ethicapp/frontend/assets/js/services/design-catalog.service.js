// The teacher's designs and the designs other teachers share, as GET /designs
// returns them (#1326, epic #1321): each one is `{ design, ...row }`, the
// stored document under `design` and the row's fields beside it (id, case,
// language, tags, visibility, lock, lineage). helpers/listed-design.js reads
// a listed design's title, phases and validity. Saving sends the document as
// `design` and the column fields (case, language, tags) on their own.

function tagIdsOf(tags) {
    return (Array.isArray(tags) ? tags : []).map(tag => tag.id);
}

let DesignCatalogService = ($rootScope, $http) => {
    const service = {
        designs: [],
        hasLoadedDesigns: false,
        listeners: {}, // Subscribed listeners

        // Resolves true when the designs were loaded, and false when the
        // request failed: the designs loaded before, if any, are kept.
        async loadDesigns() {
            try {
                const response = await $http.get("/designs");

                // Validate the response structure
                if (response.data.status === "ok" && Array.isArray(response.data.result)) {
                    service.designs = response.data.result; // Assign the fetched designs
                    service.hasLoadedDesigns = true;
                    return true;
                }
                console.error("Unexpected /designs response format", response.data);
            } catch (error) {
                console.error("Error loading designs:", error);
            }
            return false;
        },

        applyPrivateVisibilityToDesigns(designIds = []) {
            const affectedDesignIds = new Set(designIds.map(id => Number(id)));
            if (affectedDesignIds.size === 0) {
                return;
            }

            service.designs.forEach((design) => {
                if (affectedDesignIds.has(Number(design.id))) {
                    design.visibility = "private";
                    design.public = false;
                }
            });

            service.notifyListeners("onDesignCatalogUpdated", {
                response: null,
            });
        },

        async getDesigns(reload = false) {
            if (reload || !service.hasLoadedDesigns) {
                await service.loadDesigns();
            }
            return service.designs;
        },

        async getDesignById(id, reload = false) {
            if (reload || !service.hasLoadedDesigns) {
                await service.loadDesigns();
            }
            return service.designs.find(design => design.id === id) || null;
        },

        // One of the teacher's designs as GET /designs/:id returns it: the
        // document under `design` and the row's fields beside it, among them
        // the stored completeness and its errors (`complete`,
        // `completenessErrors`, #1325), which the list does not carry. The
        // answer has no tags. Rejects with the HTTP error (404 for a design
        // the teacher may not read).
        async getDesignDetail(id) {
            const response = await $http.get(`/designs/${id}`);
            if (response.data?.status === "ok" && response.data.result
                && typeof response.data.result === "object") {
                return response.data.result;
            }
            throw new Error("Unexpected design response format.");
        },

        // Creates a design from its document and its column fields
        // (`caseId`, `languageCode`, `tags` as tag objects), and resolves the
        // new id. The new design joins the local list as GET /designs would
        // list it.
        async createDesign(document, { caseId = null, languageCode, tags = [] } = {}) {
            try {
                // Make the POST request to the API
                const response = await $http.post("/designs", {
                    design: document,
                    caseId: caseId ?? null,
                    languageCode,
                    tagIds: tagIdsOf(tags),
                });

                // Check the response status
                if (response.data.status === "ok") {
                    const newDesignId = response.data.id;

                    // Add the new design to the service's local list
                    service.designs.unshift({
                        design:       document,
                        id:           newDesignId,
                        caseId:       caseId ?? null,
                        languageCode: languageCode || "en_US",
                        tags:         Array.isArray(tags) ? tags : [],
                        public:       false,
                        visibility:   "private",
                        inUse:        false,
                        archived:     false,
                        userOwned:    true,
                    });

                    // Notify listeners
                    service.notifyListeners("onDesignCatalogUpdated", {
                        response: null });
                    return newDesignId; // Return the new design ID
                } else {
                    throw new Error("Failed to create design");
                }
            } catch (error) {
                // The caller tells the teacher why the design was not created
                // (#924), so the rejection, with its status and error code,
                // reaches it.
                console.error("Error creating design:", error);
                throw error;
            }
        },

        async togglePublicVisibility(id) {
            const design = service.designs.find(d => d.id === id);
            if (!design) return;

            const previousPublic = design.public;
            const previousVisibility = design.visibility || (design.public ? "public" : "private");

            try {
                const response = await $http({ url: `/designs/${id}/toggle_public`, method: "PATCH" });
                const result = response.data?.result || {};
                design.visibility = result.visibility || (design.public ? "public" : "private");
                design.public = result.public === true || design.visibility === "public";
                design.caseId = result.caseId ?? design.caseId;

                // Notify listeners
                service.notifyListeners("onDesignCatalogUpdated", {
                    response: null });
                return result;
            } catch (error) {
                console.error(`Failed to change public property of design with id: '${id}'`, error);

                design.public = previousPublic;
                design.visibility = previousVisibility;

                // Notify listeners
                service.notifyListeners("onDesignCatalogUpdated", {
                    response: null });
                throw error;
            }
        },

        // Marks a listed design as in use once an activity is launched from
        // it, so the Designs page keeps it from being deleted without
        // reading the list again. The server says the same from then on
        // (`inUse`, from its activities).
        markDesignInUse(id) {
            const design = service.designs.find(d => d.id === id);
            if (design && design.inUse !== true) {
                design.inUse = true;
                service.notifyListeners("onDesignCatalogUpdated", {
                    response: null });
            }
        },

        async importDesign(id) {
            try {
                // Make the API call to duplicate the design
                const response = await $http({ url: `/designs/${id}/duplicate`, method: "POST" });

                // Check if the duplication was successful
                if (response.data.status === "ok" && response.data.id) {
                    await service.getDesigns(true);
                    service.notifyListeners("onDesignCatalogUpdated", {
                        response: null });
                    // The copy's id, so the Designs page can open it (#975).
                    return response.data.id;
                } else {
                    console.error("Error: Unexpected response format during design import", response.data);
                    throw new Error("Unexpected response format during design import");
                }
            } catch (error) {
                console.error(`Failed to import design with id: '${id}'`, error);
                throw error;
            }
        },

        async duplicateDesign(id) {
            // Implementation of duplication is exactly the same as importing;
            // it resolves with the copy's id.
            return service.importDesign(id);
        },

        async deleteDesign(id) {
            try {
                // Make the DELETE request to the API
                const response = await $http({
                    url: `/designs/${id}`,
                    method: "DELETE",
                });

                // Check the response status
                const data = response.data;
                if (data.status === "ok") {
                    // Reload the designs after successful deletion
                    await service.getDesigns(true);
                    service.notifyListeners("onDesignCatalogUpdated", {
                        response: null });
                    return true;
                }
                throw new Error("Failed to delete design");
            } catch (error) {
                // Callers tell the teacher why the delete failed (#963), so the
                // rejection, with its status and error code (DESIGN_IN_USE),
                // reaches them.
                console.error(`Error deleting design with id '${id}':`, error);
                throw error;
            }
        },

        async updateDesignArchived(id, archived) {
            try {
                const response = await $http({
                    url: `/designs/${id}/archive`,
                    method: "PATCH",
                    data: { archived },
                });

                const design = service.designs.find(d => d.id === id);
                if (design) {
                    design.archived = response.data?.result?.archived === true;
                }
                await service.getDesigns(true);
                service.notifyListeners("onDesignCatalogUpdated", {
                    response: null });
                return response.data.result;
            } catch (error) {
                console.error(`Error updating archived status for design with id '${id}':`, error);
                throw error;
            }
        },

        // Saves a design's document and its column fields (`caseId`,
        // `languageCode`, `tags` as tag objects). `expectedContentRevision`,
        // the `contentRevision` GET /designs/:id gave, makes the server refuse
        // the save with 409 DESIGN_CHANGED when the design changed since
        // (#1438); left out, the save writes whatever the design holds.
        // Resolves `{ saved: true, contentRevision }`, the design's revision
        // after the save, null when the answer has none.
        async updateDesign(designId, document, { caseId = null, languageCode, tags = [] } = {},
            { expectedContentRevision } = {}) {
            try {
                const data = {
                    design: document,
                    caseId: caseId ?? null,
                    languageCode,
                    tagIds: tagIdsOf(tags),
                };
                if (Number.isSafeInteger(expectedContentRevision) && expectedContentRevision >= 1) {
                    data.expectedContentRevision = expectedContentRevision;
                }
                // Make the PATCH request to the API
                const response = await $http({
                    url:    `/designs/${designId}`,
                    method: "PATCH",
                    data,
                });

                // Check the response status
                if (response.data.status === "ok") {
                    // Reload the designs after successful update
                    await service.loadDesigns();
                    service.notifyListeners("onDesignCatalogUpdated", {
                        response: null });
                    const revision = response.data.contentRevision;
                    return {
                        saved:           true,
                        contentRevision: Number.isSafeInteger(revision) ? revision : null,
                    };
                } else {
                    throw new Error("Failed to update design");
                }
            } catch (error) {
                // Callers tell the teacher why the save failed (#730), so the
                // rejection, with its status and error code, reaches them.
                console.error(`Error updating design with id '${designId}':`, error);
                throw error;
            }
        },

        // The case inputs the design's services require as edited, and which
        // of them its case does not provide (#1220): what saving it would
        // check, without saving. Resolves to `{ inputs, missing, unchecked }`.
        async checkCaseInputs(designId, document, caseId = null) {
            const response = await $http.post("/designs/case-inputs", {
                design:   document,
                caseId:   caseId ?? null,
                designId: designId || null,
            });
            if (response.data?.status === "ok" && response.data.result) {
                return response.data.result;
            }
            throw new Error("Unexpected case inputs response format.");
        },

        isDesignValid: async function(designId) {
            try {
                // Call the API endpoint
                const response = await $http.get(`/designs/${designId}/valid`);
                // console.debug(`[isDesignValid] ${JSON.stringify(response)}`);

                // Check the response
                if (response.data.status === 'ok' && typeof response.data.valid === 'boolean') {
                    return response.data.valid; // Return the validity status
                } else {
                    console.error('Unexpected response format:', response.data);
                    throw new Error('Invalid response format');
                }
            } catch (error) {
                console.error('Error checking design validity:', error);
                throw error; // Propagate the error
            }
        },

        // The AI services the design enables, by phase, and whether each can
        // run in an activity launched now (#969): an array of
        // { phaseNumber, serviceId, canRun }, empty for a design with none.
        // Names come from ExternalServicesCatalogService. Rejects with the
        // HTTP error (404 for a design the teacher may not launch).
        async getDesignAiServices(designId) {
            const response = await $http.get(`/designs/${designId}/ai-services`);
            if (response.data?.status !== "ok" || !Array.isArray(response.data.services)) {
                throw new Error("Unexpected response format");
            }
            return response.data.services;
        },

        registerListener: (eventName, callback) => {
            if (!service.listeners[eventName]) {
                service.listeners[eventName] = [];
            }
            service.listeners[eventName].push(callback);
        },

        unregisterListener: function (eventName, callback) {
            if (service.listeners[eventName]) {
                service.listeners[eventName] = service.listeners[eventName].filter(
                    (listener) => listener !== callback
                );
            }
        },

        notifyListeners: (eventName, data) => {
            if (service.listeners[eventName]) {
                service.listeners[eventName].forEach((callback) => callback(data));
            }
        },
    };

    return service;
};

export { DesignCatalogService };
