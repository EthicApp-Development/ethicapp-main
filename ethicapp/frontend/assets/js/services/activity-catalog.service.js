let ActivityCatalogService = ($http) => {
    const service = {
        activities: [],
        listeners: {}, // Subscribed listeners

        getActivities() {
            return service.activities;
        },

        async loadActivities() {
            try {
                const response = await $http({
                    url: "/activities",
                    method: "GET",
                    data: {}
                });
                
                // Assign activities or an empty array if response is not as
                // expected. Each activity carries its design's id and title
                // (`designId`, `designTitle`), not the design document (#1055).
                service.activities = Array.isArray(response.data.activities) ?
                    response.data.activities : [];

                service.notifyListeners("onActivityCatalogUpdated", { 
                    response: null });

                return service.activities;
                
            } catch (error) {
                console.error("[ActivityCatalogService::loadActivities] Error fetching activities:", error);
                service.activities = [];
                return service.activities;
            }
        },

        // Archives (`archived` true) or restores (false) the activity of
        // session `sessionId` (#1048), and updates the cached activity with
        // the flag the server answers. Resolves with `{ id, archived }`. A
        // failure rejects with the $http rejection, whose status and
        // `data.code` say why: 409 ACTIVITY_NOT_FINISHED for an activity that
        // is not finished.
        async setArchived(sessionId, archived) {
            const response = await $http({
                method: "PATCH",
                url:    `/activities/${sessionId}/archive`,
                data:   { archived: archived === true },
            });

            const result = response.data?.result;
            const activity = service.activities
                .find(act => Number(act.sessionId) === Number(sessionId));
            if (activity) {
                activity.archived = result?.archived === true;
            }

            service.notifyListeners("onActivityCatalogUpdated", {
                response: null });

            return result;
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

export { ActivityCatalogService };
