// The suite's `test`: Playwright's, with the project's locale, the teacher's
// and the students' API contexts, an activity factory and a record of the
// page's console errors.
import { test as base, expect } from "@playwright/test";
import { BASE_URL, STUDENTS, TEACHER, storageStatePath } from "./environment.js";
import { translator } from "./i18n.js";
import * as api from "./activity-api.js";

function signedInContext(playwright, account) {
    return playwright.request.newContext({
        baseURL:      BASE_URL,
        storageState: storageStatePath(account),
    });
}

// Loads that fail on a stack in its default state, and that the teacher app
// handles: an installation without a logo of its own answers 404 for
// /institution/logo, and the shell hides the logo's slot.
const EXPECTED_FAILED_LOADS = [/\/institution\/logo$/];

export const test = base.extend({
    // The locale a project runs in, "es_CL" or "en_US" (playwright.config.js).
    appLocale: ["es_CL", { option: true, scope: "worker" }],

    // Whether the suite answers the browser's profile reads with the
    // project's locale (`profileLocale` below). A test that saves the
    // profile and reads it back turns it off with
    // `test.use({ profileLocaleOverride: false })`.
    profileLocaleOverride: [true, { option: true }],

    // The teacher app takes its language from the browser, then from the
    // profile's `preferred_locale` (GET /users/profile) once it loads. Both
    // projects share the seeded teacher, so the suite leaves its saved
    // language as it is and answers the browser's profile reads with the
    // project's locale; everything else in the response is the server's.
    // The profile can be saved without a reCAPTCHA token since #1583: the
    // test that saves it turns the override off, so it reads back what it
    // saved, and restores the teacher's name and language when it ends.
    profileLocale: [async ({ context, appLocale, profileLocaleOverride }, use) => {
        if (!profileLocaleOverride) {
            await use(appLocale);
            return;
        }
        await context.route(/\/users\/profile(\?.*)?$/, async route => {
            if (route.request().method() !== "GET") {
                await route.fallback();
                return;
            }
            const response = await route.fetch();
            const body = await response.json();
            if (body?.data) {
                body.data.preferred_locale = appLocale;
            }
            await route.fulfill({ response, json: body });
        });
        await use(appLocale);
        // A profile read still in flight when the test ends is dropped.
        await context.unrouteAll({ behavior: "ignoreErrors" });
    }, { auto: true }],

    t: async ({ appLocale }, use) => {
        await use(translator(appLocale));
    },

    teacherApi: async ({ playwright }, use) => {
        const context = await signedInContext(playwright, TEACHER);
        await use(context);
        await context.dispose();
    },

    studentApis: async ({ playwright }, use) => {
        const contexts = await Promise.all(
            STUDENTS.map(student => signedInContext(playwright, student)));
        await use(contexts);
        await Promise.all(contexts.map(context => context.dispose()));
    },

    // Console errors and uncaught exceptions of `page`, as text, except the
    // failed loads of EXPECTED_FAILED_LOADS.
    consoleErrors: async ({ page }, use) => {
        const errors = [];
        page.on("console", message => {
            if (message.type() !== "error") {
                return;
            }
            const { url } = message.location();
            if (/^Failed to load resource/.test(message.text())
                && EXPECTED_FAILED_LOADS.some(pattern => pattern.test(url))) {
                return;
            }
            errors.push(`console: ${message.text()}${url ? ` (${url})` : ""}`);
        });
        page.on("pageerror", error => {
            errors.push(`pageerror: ${error.message}`);
        });
        await use(errors);
    },

    // Launches a fresh activity of a new two-phase design. With
    // `join: true` the three students join it. Resolves with
    // `{ sessionId, code, title, description, students }`, where each
    // student that joined is `{ api, id, name }`.
    launchActivity: async ({ teacherApi, studentApis }, use, testInfo) => {
        await use(async ({ join = false } = {}) => {
            const title = `E2E ${testInfo.title}`.slice(0, 80);
            const description = `${testInfo.project.name} ${Date.now().toString(36)}`;
            const designId = await api.createDesign(teacherApi, api.twoPhaseDesign(title));
            const launched = await api.launchActivity(teacherApi, {
                designId, name: title, description,
            });
            const students = [];
            if (join) {
                for (const student of studentApis) {
                    await api.joinActivity(student, launched.code);
                }
                const listed = await api.participants(teacherApi, launched.sessionId);
                for (const student of studentApis) {
                    const id = await api.studentId(student);
                    const { name } = listed.find(user => user.id === id);
                    students.push({ api: student, id, name });
                }
            }
            return { ...launched, designId, title, description, students };
        });
    },
});

export { expect };
