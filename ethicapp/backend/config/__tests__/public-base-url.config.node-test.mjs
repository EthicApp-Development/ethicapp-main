// ETHICAPP_PUBLIC_BASE_URL (#1302): the public origin a takeout package names
// as its source. Only an http(s) origin is accepted, normalized without a
// trailing slash; the startup error never repeats the value.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    PUBLIC_BASE_URL_VARIABLE,
    readPublicBaseUrl,
    reportPublicBaseUrlProblem,
} from "../public-base-url.config.js";

const read = value => readPublicBaseUrl({ [PUBLIC_BASE_URL_VARIABLE]: value });

describe("ETHICAPP_PUBLIC_BASE_URL (#1302)", () => {
    it("accepts an http(s) origin and normalizes it", () => {
        for (const [value, origin] of [
            ["https://ethicapp.example.org", "https://ethicapp.example.org"],
            ["https://ethicapp.example.org/", "https://ethicapp.example.org"],
            [" HTTPS://EthicApp.Example.org ", "https://ethicapp.example.org"],
            ["http://localhost:8080", "http://localhost:8080"],
            ["https://ethicapp.example.org:443/", "https://ethicapp.example.org"],
            ["http://[::1]:8080", "http://[::1]:8080"],
        ]) {
            assert.deepEqual(read(value), { baseUrl: origin, problem: null }, value);
        }
    });

    it("refuses a missing value", () => {
        assert.deepEqual(readPublicBaseUrl({}), { baseUrl: null, problem: "missing" });
        assert.deepEqual(read("   "), { baseUrl: null, problem: "missing" });
    });

    it("refuses a path, query, fragment, credentials or another scheme", () => {
        for (const value of [
            "https://ethicapp.example.org/app",
            "https://ethicapp.example.org/app/",
            "https://ethicapp.example.org?x=1",
            "https://ethicapp.example.org/?",
            "https://ethicapp.example.org#top",
            "https://user:secret@ethicapp.example.org",
            "https://user@ethicapp.example.org",
            "ftp://ethicapp.example.org",
            "ethicapp.example.org",
            "not a url",
        ]) {
            assert.deepEqual(read(value), { baseUrl: null, problem: "invalid" }, value);
        }
    });

    it("logs one error without the value when it is missing or invalid", () => {
        const lines = [];
        const logger = { error: (...args) => lines.push(args.join(" ")) };

        assert.equal(reportPublicBaseUrlProblem({}, logger), "missing");
        assert.equal(reportPublicBaseUrlProblem({
            [PUBLIC_BASE_URL_VARIABLE]: "https://user:secret@ethicapp.example.org",
        }, logger), "invalid");
        assert.equal(reportPublicBaseUrlProblem({
            [PUBLIC_BASE_URL_VARIABLE]: "https://ethicapp.example.org",
        }, logger), null);

        assert.equal(lines.length, 2);
        assert.match(lines[0], /ETHICAPP_PUBLIC_BASE_URL is missing/);
        assert.match(lines[1], /PUBLIC_BASE_URL_NOT_CONFIGURED/);
        assert.equal(lines.some(line => line.includes("secret")), false);
    });
});
