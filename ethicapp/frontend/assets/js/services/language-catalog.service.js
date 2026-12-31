// The interface language for a locale: es_* (or es) is es_CL, any other
// locale en_US (AGENTS.md section 9). The run block of teacher-admin.mjs
// applies the profile's `preferred_locale` with it.
let LanguageCatalogService = () => {
    function normalizeUiLanguage(languageCode) {
        const normalized = String(languageCode || "").replace("-", "_");
        if (normalized === "es" || normalized.startsWith("es_")) {
            return "es_CL";
        }
        return "en_US";
    }

    return {
        getUiLanguageCodeForLocale(languageCode) {
            return normalizeUiLanguage(languageCode);
        },
    };
};

export { LanguageCatalogService };
