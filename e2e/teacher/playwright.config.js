// Browser smoke suite and characterization tests of the teacher app (#1513,
// epic #1501). It runs against a running Compose stack, never inside an image
// build: see TESTING.md, "Teacher browser suite".
import { defineConfig } from "@playwright/test";
import { BASE_URL, TEACHER, storageStatePath } from "./support/environment.js";

// The installed Google Chrome by default, so a developer host needs no
// browser download. E2E_BROWSER=chromium uses Playwright's own Chromium
// instead, after `npx playwright install chromium`.
const browser = process.env.E2E_BROWSER || "chrome";
const browserUse = browser === "chromium" ? {} : { channel: browser };

// One project per supported locale. The teacher's profile and the browser
// both prefer the project's locale (support/fixtures.js sets the profile).
const localeProject = (appLocale, browserLocale) => ({
    name:         appLocale,
    dependencies: ["setup"],
    testMatch:    /.*\.spec\.js/,
    use:          {
        appLocale,
        locale:       browserLocale,
        storageState: storageStatePath(TEACHER),
    },
});

export default defineConfig({
    testDir:       "./tests",
    // The tests share the seeded teacher and students, and a project sets the
    // teacher's preferred locale for its whole run: one test at a time.
    workers:       1,
    fullyParallel: false,
    forbidOnly:    Boolean(process.env.CI),
    // No retries: a flaky test should fail, not pass on its second try.
    retries:       0,
    timeout:       60_000,
    expect:        { timeout: 10_000 },
    reporter:      [["list"], ["html", { open: "never" }]],
    use:           {
        ...browserUse,
        baseURL:           BASE_URL,
        headless:          true,
        // The dashboard's two-column layout with the detail panel as a third
        // column, as in frame D of docs/design/teacher-activity-dashboard.
        viewport:          { width: 1920, height: 1080 },
        timezoneId:        "America/Santiago",
        actionTimeout:     10_000,
        navigationTimeout: 20_000,
        trace:             "retain-on-failure",
        screenshot:        "only-on-failure",
    },
    projects: [
        { name: "setup", testMatch: /global\.setup\.js/ },
        localeProject("es_CL", "es-CL"),
        localeProject("en_US", "en-US"),
    ],
});
