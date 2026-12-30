// The teacher's designs and the designs other teachers share, as GET /designs
// returns them (#1326, epic #1321): each one is `{ design, ...row }`, the
// stored document under `design` and the row's fields beside it (id, case,
// language, tags, visibility, lock, lineage). helpers/listed-design.js reads
// a listed design's title, phases and validity. What the launch wizard, the
// home, Activities and the Takeout import read; the designs area, which
// creates, edits and shares designs, is the React teacher app's (#1561).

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

        // Marks a listed design as in use once an activity is launched from
        // it, without reading the list again. The server says the same from
        // then on (`inUse`, from its activities).
        markDesignInUse(id) {
            const design = service.designs.find(d => d.id === id);
            if (design && design.inUse !== true) {
                design.inUse = true;
                service.notifyListeners("onDesignCatalogUpdated", {
                    response: null });
            }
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
