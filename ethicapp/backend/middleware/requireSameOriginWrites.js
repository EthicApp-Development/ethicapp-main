// Refuses a state-changing request that a browser sent from another site.
//
// Browsers say where a request comes from: `Sec-Fetch-Site` in current
// versions, and `Origin` on every cross-origin request and on same-origin
// requests other than GET and HEAD. A request with neither header does not
// come from a page in a browser (a service calling this backend, a script, a
// test), and it carries no browser session to misuse, so it passes.

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const SAME_ORIGIN_FETCH_SITES = new Set(["same-origin", "none"]);

export const CROSS_ORIGIN_REQUEST_CODE = "CROSS_ORIGIN_REQUEST";

function hostnameOf(host) {
    try {
        return new URL(`http://${host}`).hostname.toLowerCase();
    } catch {
        return null;
    }
}

function originHostname(origin) {
    try {
        return new URL(origin).hostname.toLowerCase();
    } catch {
        return null;
    }
}

export function isSameOriginWrite(req) {
    if (SAFE_METHODS.has(String(req.method).toUpperCase())) {
        return true;
    }

    const fetchSite = req.get("Sec-Fetch-Site");
    if (fetchSite) {
        return SAME_ORIGIN_FETCH_SITES.has(fetchSite.toLowerCase());
    }

    const origin = req.get("Origin");
    if (!origin) {
        return true;
    }

    // The NGINX edge forwards the Host the browser used, without the port.
    const requestHostname = hostnameOf(req.get("Host") || "");
    return requestHostname !== null && originHostname(origin) === requestHostname;
}

export default function requireSameOriginWrites(req, res, next) {
    if (isSameOriginWrite(req)) {
        return next();
    }

    return res.status(403).json({
        status:  "err",
        code:    CROSS_ORIGIN_REQUEST_CODE,
        message: "This request was sent from another site.",
    });
}
