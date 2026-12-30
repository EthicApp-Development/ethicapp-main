// The teacher's designs and the designs other teachers share, as GET /designs
// returns them (#1326, epic #1321): each one is `{ design, ...row }`, the
// stored document under `design` and the row's fields beside it (id, case,
// language, tags, visibility, lock, lineage). helpers/listed-design.js reads
// a listed design's title, phases and validity. What the home, Activities
// and the Takeout import read; the designs area, which creates, edits and
// shares designs, is the React teacher app's (#1561), and so is the launch
// wizard (#1581).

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
