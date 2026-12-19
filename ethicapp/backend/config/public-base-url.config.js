/**
 * ETHICAPP_PUBLIC_BASE_URL: the public origin teachers open ethicapp at, for
 * example `https://ethicapp.example.org` (#1302, epic #1296). A takeout
 * package names it as its source (the manifest's `source.baseUrl` and each
 * case representation's `metadata.export.sourceInstance`).
 *
 * It is an absolute http(s) URL with nothing but scheme, host and an
 * optional port; a trailing slash is accepted and dropped. A path, query,
 * fragment or credentials make it invalid. ethicapp keeps running without a
 * valid value: the takeout processor logs one error at startup and fails
 * takeout requests with PUBLIC_BASE_URL_NOT_CONFIGURED.
 */

export const PUBLIC_BASE_URL_VARIABLE = "ETHICAPP_PUBLIC_BASE_URL";

/**
 * The configured public origin, or why there is none. Never echoes an
 * invalid value.
 * @param {Record<string, string|undefined>} [env]
 * @returns {{ baseUrl: string|null, problem: "missing"|"invalid"|null }}
 */
export function readPublicBaseUrl(env = process.env) {
    const raw = typeof env[PUBLIC_BASE_URL_VARIABLE] === "string"
        ? env[PUBLIC_BASE_URL_VARIABLE].trim()
        : "";
    if (!raw) {
        return { baseUrl: null, problem: "missing" };
    }
    let url;
    try {
        url = new URL(raw);
    } catch {
        return { baseUrl: null, problem: "invalid" };
    }
    const isOrigin = (url.protocol === "http:" || url.protocol === "https:")
        && url.hostname !== ""
        && url.username === ""
        && url.password === ""
        && url.pathname === "/"
        && url.search === ""
        && url.hash === ""
        && !/[?#]/.test(raw);
    return isOrigin
        ? { baseUrl: url.origin, problem: null }
        : { baseUrl: null, problem: "invalid" };
}

/**
 * Logs one error when ETHICAPP_PUBLIC_BASE_URL is missing or invalid, without
 * its value; called once at startup.
 * @param {Record<string, string|undefined>} [env]
 * @param {{ error: Function }} [logger]
 * @returns {"missing"|"invalid"|null} The problem, if any.
 */
export function reportPublicBaseUrlProblem(env = process.env, logger = console) {
    const { problem } = readPublicBaseUrl(env);
    if (problem) {
        logger.error(
            `[config] ${PUBLIC_BASE_URL_VARIABLE} is ${problem}: set it to the public http(s) `
            + "origin teachers open ethicapp at, such as https://ethicapp.example.org. Until "
            + "then, takeout packages fail with PUBLIC_BASE_URL_NOT_CONFIGURED."
        );
    }
    return problem;
}
