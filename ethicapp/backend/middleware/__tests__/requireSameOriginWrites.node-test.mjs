import assert from "node:assert/strict";
import { describe, it } from "node:test";

import requireSameOriginWrites, { isSameOriginWrite } from "../requireSameOriginWrites.js";

function request(method, headers = {}) {
    const lower = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
    return { method, get: name => lower[name.toLowerCase()] };
}

const HOST = { Host: "ethicapp.example" };

describe("isSameOriginWrite", () => {
    it("lets reads through, wherever they come from", () => {
        for (const method of ["GET", "HEAD", "OPTIONS", "get"]) {
            assert.equal(isSameOriginWrite(request(method, {
                ...HOST, "Sec-Fetch-Site": "cross-site", Origin: "https://other.example",
            })), true, method);
        }
    });

    it("lets a write without browser headers through", () => {
        for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
            assert.equal(isSameOriginWrite(request(method, HOST)), true, method);
        }
    });

    it("decides by Sec-Fetch-Site when the browser sends it", () => {
        const cases = [["same-origin", true], ["none", true], ["Same-Origin", true],
            ["same-site", false], ["cross-site", false], ["unknown", false]];
        for (const [site, expected] of cases) {
            assert.equal(isSameOriginWrite(request("POST", { ...HOST, "Sec-Fetch-Site": site })), expected, site);
        }
        // Sec-Fetch-Site wins over a matching Origin.
        assert.equal(isSameOriginWrite(request("POST", {
            ...HOST, "Sec-Fetch-Site": "cross-site", Origin: "https://ethicapp.example",
        })), false);
    });

    it("compares Origin with Host otherwise", () => {
        const cases = [
            ["https://ethicapp.example", true],
            ["https://ETHICAPP.example", true],
            ["https://ethicapp.example:8443", true],
            ["https://other.example", false],
            ["https://sub.ethicapp.example", false],
            ["https://ethicapp.example.other.example", false],
            ["null", false],
            ["not a url", false],
        ];
        for (const [origin, expected] of cases) {
            assert.equal(isSameOriginWrite(request("POST", { ...HOST, Origin: origin })), expected, origin);
        }
        assert.equal(isSameOriginWrite(request("POST", {
            Host: "ethicapp.example:8080", Origin: "http://ethicapp.example:8080",
        })), true);
        assert.equal(isSameOriginWrite(request("POST", { Origin: "https://ethicapp.example" })), false,
            "no Host to compare with");
    });
});

describe("requireSameOriginWrites", () => {
    it("continues for a same-origin write", () => {
        let continued = false;
        requireSameOriginWrites(request("POST", { ...HOST, "Sec-Fetch-Site": "same-origin" }), {}, () => {
            continued = true;
        });
        assert.equal(continued, true);
    });

    it("answers 403 CROSS_ORIGIN_REQUEST otherwise, without continuing", () => {
        const sent = {};
        const res = {
            status(code) { sent.status = code; return res; },
            json(body) { sent.body = body; return res; },
        };
        requireSameOriginWrites(request("DELETE", { ...HOST, "Sec-Fetch-Site": "cross-site" }), res, () => {
            sent.continued = true;
        });
        assert.equal(sent.status, 403);
        assert.equal(sent.body.code, "CROSS_ORIGIN_REQUEST");
        assert.equal(sent.continued, undefined);
    });
});
