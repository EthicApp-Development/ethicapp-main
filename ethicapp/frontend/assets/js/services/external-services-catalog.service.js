// The teacher UI's client for the external services API. Every request
// carries the language the teacher UI is showing (`locale`, #745), so service
// names and descriptor labels match the rest of the screen.

export function ExternalServicesCatalogService($http, LanguageCatalogService) {
    // One cached listing per UI language and requested set of scopes.
    const servicesByKey = new Map();
    // Listings being loaded, so concurrent callers share one request.
    const loadingByKey = new Map();

    function currentLocale() {
        return LanguageCatalogService?.getCurrentUiLanguageCode?.() || "en_US";
    }

    function cacheKey(scopes, locale) {
        return `${locale}|${scopes.join(",")}`;
    }

    const service = {
        async loadServices(scopes = []) {
            const locale = currentLocale();
            const response = await $http.get("/external-services", {
                params: { scope: scopes, locale },
            });
            if (response.data?.status === "ok" && Array.isArray(response.data.result)) {
                servicesByKey.set(cacheKey(scopes, locale), response.data.result);
                return response.data.result;
            }

            throw new Error("Unexpected external services response format.");
        },

        async getServices({ scopes = [], reload = false } = {}) {
            const key = cacheKey(scopes, currentLocale());
            if (!reload && servicesByKey.has(key)) {
                return servicesByKey.get(key);
            }
            if (!reload && loadingByKey.has(key)) {
                return loadingByKey.get(key);
            }

            const loading = service.loadServices(scopes)
                .finally(() => loadingByKey.delete(key));
            loadingByKey.set(key, loading);
            return loading;
        },
    };

    return service;
}
