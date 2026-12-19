/**
 * The installation's public base URL as a takeout package names it (#1302):
 * the manifest's `source.baseUrl`, recorded with each request
 * (takeout_requests.source_base_url, V53) from the origin the teacher used.
 */

const MAX_LENGTH = 2048;

/**
 * The http(s) origin of a URL (scheme, host and port), or null.
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizeSourceBaseUrl(value) {
    if (typeof value !== "string" || value.length === 0 || value.length > MAX_LENGTH) {
        return null;
    }
    let url;
    try {
        url = new URL(value);
    } catch {
        return null;
    }
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
        return null;
    }
    return url.origin;
}

function hostnameOf(origin) {
    try {
        return new URL(origin).hostname.toLowerCase();
    } catch {
        return null;
    }
}

/**
 * The origin a teacher's request reached the installation at. The browser's
 * `Origin` header names it with its port, and is used when its host is the
 * request's host (the NGINX edge forwards the host without the port);
 * otherwise the request's protocol and `Host`.
 * @param {import("express").Request} req
 * @returns {string|null}
 */
export function requestSourceBaseUrl(req) {
    const host = req.get("Host") || "";
    const fromHost = normalizeSourceBaseUrl(`${req.protocol}://${host}`);
    const fromOrigin = normalizeSourceBaseUrl(req.get("Origin") || "");
    if (fromOrigin && fromHost && hostnameOf(fromOrigin) === hostnameOf(fromHost)) {
        return fromOrigin;
    }
    return fromHost;
}
