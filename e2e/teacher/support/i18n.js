// The applications' own translation catalogs, so that a test asserts the
// text a teacher sees in the project's locale without copying it:
// - the teacher app's, ethicapp/teacher-app/src/i18n/locales/ (the React
//   teacher app bundles them; the AngularJS shell at /home reads them too,
//   under /assets/locales/);
// - the sign-in page's, the auth frontend's locales.
// An unknown key throws, so a renamed key fails loudly.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const TEACHER_LOCALES = path.join(repositoryRoot, "ethicapp/teacher-app/src/i18n/locales");
const AUTH_LOCALES = path.join(repositoryRoot, "auth-backend/frontend/src/i18n/locales");

// `{{ name }}` placeholders, as angular-translate interpolates them.
function interpolate(text, params) {
    return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, name) =>
        Object.hasOwn(params, name) ? String(params[name]) : match);
}

/**
 * The teacher app's translator for `locale` ("es_CL" or "en_US"):
 * `t(key, params)`.
 */
export function translator(locale) {
    const messages = JSON.parse(readFileSync(path.join(TEACHER_LOCALES, `${locale}.json`), "utf8"));
    return (key, params = {}) => {
        if (!Object.hasOwn(messages, key)) {
            throw new Error(`No "${key}" in the teacher app's ${locale} catalog.`);
        }
        return interpolate(messages[key], params);
    };
}

/**
 * The sign-in page's translator for `locale`: `t("login.submit")`.
 */
export async function authTranslator(locale) {
    const catalogUrl = pathToFileURL(path.join(AUTH_LOCALES, `${locale}.js`)).href;
    const { default: messages } = await import(catalogUrl);
    return key => {
        const text = key.split(".").reduce((node, part) => node?.[part], messages);
        if (typeof text !== "string") {
            throw new Error(`No "${key}" in the auth frontend's ${locale} catalog.`);
        }
        return text;
    };
}
