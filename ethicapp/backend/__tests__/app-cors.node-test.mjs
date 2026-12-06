// The teacher backend gives no other origin access: its pages are served from
// its own origin, behind the NGINX edge. app.js starts the server when it is
// imported, so this reads its source.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../app.js", import.meta.url), "utf8");

test("app.js mounts no CORS middleware", () => {
    assert.doesNotMatch(source, /from "cors"/u);
    assert.doesNotMatch(source, /\bcors\(/u);
    assert.doesNotMatch(source, /Access-Control-Allow/iu);
});
