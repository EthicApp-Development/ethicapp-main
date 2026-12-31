// Characterization tests of the teacher's profile page: what it shows for
// the seeded teacher, the password reset dialog, saving the name and the
// language, and the takeout export and import sections. Written against the
// AngularJS page (`/home#!/profile`) for epic #1503 and run against the
// React page (`/teacher/profile`) since sub-issue 07 (#1583), with the same
// assertions: only support/profile.js changed. The password reset's real
// request, which auth-backend refused for want of a reCAPTCHA token until
// #1593, has its own test since then, which runs only with E2E_SEND_MAIL=1.
//
// The suite answers the browser's profile reads with the project's locale
// (support/fixtures.js), so the language shown is the project's, except in
// the test that saves the profile, which reads back what it saved and
// restores the seeded teacher's name and language when it ends.
import { readFile } from "node:fs/promises";
import { test, expect } from "../support/fixtures.js";
import * as designApi from "../support/design-api.js";
import { uniqueTitle } from "../support/activity-data.js";
import { TeacherProfile, saveProfileThroughApi } from "../support/profile.js";
import { translator } from "../support/i18n.js";
import { TeacherDesigns } from "../support/designs.js";
import { takeoutPackageWithDesign } from "../support/takeout-package.js";
import { expectRoute } from "../support/app-routes.js";
import { SEND_MAIL } from "../support/environment.js";

async function json(response, label) {
    if (!response.ok()) {
        throw new Error(`${label} answered ${response.status()}: ${await response.text()}`);
    }
    return response.json();
}

// The gender options' catalog keys, by the profile's `sex`.
const GENDER_KEYS = { F: "female", M: "male", O: "other" };

// The takeout processors run every 15 s and the sections poll every 10 s.
const TAKEOUT_TIMEOUT_MS = 90_000;

test.describe("profile", () => {
    test("shows the teacher's name, role, fields and language", async ({
        page, t, appLocale, teacherApi,
    }) => {
        const { data: profile } = await json(await teacherApi.get("/users/profile"),
            "GET /users/profile");
        const { result: languages } = await json(await teacherApi.get("/languages"),
            "GET /languages");
        const language = languages.find(entry => entry.code === appLocale);

        const teacherProfile = new TeacherProfile(page, t);
        await teacherProfile.open();
        await expect(teacherProfile.displayName(`${profile.firstname} ${profile.lastname}`))
            .toBeVisible();
        await expect(teacherProfile.roleLabel).toBeVisible();
        await expect(teacherProfile.firstnameField).toHaveValue(profile.firstname);
        await expect(teacherProfile.lastnameField).toHaveValue(profile.lastname);
        await expect(teacherProfile.genderSelect.locator("option")).toHaveCount(3);
        await expect(teacherProfile.languageSelect.locator("option:checked"))
            .toHaveText(language.native_name || language.name);
        await expect(teacherProfile.avatarInput).toBeAttached();
        await expect(teacherProfile.saveButton).toBeVisible();
        await expect(teacherProfile.passwordNotice(profile.email)).toBeVisible();
    });

    test("the gender options are in the page's language", async ({
        page, t, teacherApi,
    }) => {
        const { data: profile } = await json(await teacherApi.get("/users/profile"),
            "GET /users/profile");
        const teacherProfile = new TeacherProfile(page, t);
        await teacherProfile.open();

        await expect(teacherProfile.genderSelect.locator("option"))
            .toHaveText([t("female"), t("male"), t("other")]);
        await expect(teacherProfile.genderSelect.locator("option:checked"))
            .toHaveText(t(GENDER_KEYS[profile.sex]));
    });

    test("the password reset asks for confirmation in a dialog", async ({
        page, t, teacherApi,
    }) => {
        const { data: profile } = await json(await teacherApi.get("/users/profile"),
            "GET /users/profile");
        const teacherProfile = new TeacherProfile(page, t);
        await teacherProfile.open();

        await expect(teacherProfile.passwordResetDialog).toBeHidden();
        await teacherProfile.changePasswordButton.click();
        await expect(teacherProfile.passwordResetDialog).toBeVisible();
        await expect(teacherProfile.passwordResetMessage(profile.email)).toBeVisible();
        await expect(teacherProfile.passwordResetConfirm).toBeVisible();

        await teacherProfile.passwordResetCancel.click();
        await expect(teacherProfile.passwordResetDialog).toBeHidden();
    });

    // The real request, with reCAPTCHA enabled on the development stack: a
    // signed-in teacher's own address needs no token (#1593). auth-backend
    // stores a reset token and mails the link; the password and the session
    // stay as they were. Opt-in, since it sends that mail; skipped before
    // any fixture runs, so a run without the flag needs no signed-in state.
    test.describe("with E2E_SEND_MAIL=1", () => {
        test.skip(!SEND_MAIL, "Sends a real reset mail through the stack's SMTP settings; "
            + "set E2E_SEND_MAIL=1 to run it.");

        test("the password reset emails the teacher's own address", async ({
            page, t, teacherApi,
        }) => {
            const { data: profile } = await json(await teacherApi.get("/users/profile"),
                "GET /users/profile");
            const teacherProfile = new TeacherProfile(page, t);
            await teacherProfile.open();

            await teacherProfile.changePasswordButton.click();
            const reset = teacherProfile.waitForPasswordReset();
            await teacherProfile.passwordResetConfirm.click();
            const response = await reset;

            expect(response.request().postDataJSON()).toEqual({ email: profile.email });
            expect(response.status(), await response.text()).toBe(200);
            await expect(teacherProfile.message("profile_password_reset_success")).toBeVisible();
            await expect(teacherProfile.passwordResetDialog).toBeHidden();
            // Still signed in: the request changed nothing of the session.
            await json(await teacherApi.get("/users/profile"), "GET /users/profile");
        });
    });
});

test.describe("profile saving", () => {
    // The page reads the saved language back, so the browser's profile reads
    // are the server's here.
    test.use({ profileLocaleOverride: false });

    test("saves the name and the language, and reads them back", async ({
        page, t, appLocale, teacherApi,
    }) => {
        const { data: original } = await json(await teacherApi.get("/users/profile"),
            "GET /users/profile");
        const { result: languages } = await json(await teacherApi.get("/languages"),
            "GET /languages");
        const savedLocale = appLocale === "es_CL" ? "en_US" : "es_CL";
        const savedLanguage = languages.find(entry => entry.code === savedLocale);
        const firstname = `E2E ${Date.now().toString(36)}`;
        const fullName = `${firstname} ${original.lastname ?? ""}`.trim();

        // The page opens in the project's language.
        await saveProfileThroughApi(teacherApi, { ...original, preferred_locale: appLocale });
        try {
            const teacherProfile = new TeacherProfile(page, t);
            await teacherProfile.open();
            await teacherProfile.firstnameField.fill(firstname);
            await teacherProfile.languageSelect.selectOption(savedLocale);
            await teacherProfile.saveButton.click();

            // The page switches to the saved language, and the top bar
            // shows the new name.
            const savedProfile = new TeacherProfile(page, translator(savedLocale));
            await expect(savedProfile.message("profile_update_success")).toBeVisible();
            await expect(savedProfile.saveButton).toBeVisible();
            await expect(savedProfile.displayName(fullName)).toBeVisible();
            await expect(page.getByRole("banner").getByRole("link", { name: fullName }))
                .toBeVisible();

            // The server keeps both, and the page reads them back.
            const { data: stored } = await json(await teacherApi.get("/users/profile"),
                "GET /users/profile");
            expect(stored.firstname).toBe(firstname);
            expect(stored.preferred_locale).toBe(savedLocale);
            await page.reload();
            await expect(savedProfile.firstnameField).toHaveValue(firstname);
            await expect(savedProfile.languageSelect.locator("option:checked"))
                .toHaveText(savedLanguage.native_name || savedLanguage.name);
        } finally {
            // The seeded teacher's name, gender and language, for the other tests.
            await saveProfileThroughApi(teacherApi, original);
        }
    });
});

test.describe("takeout export", () => {
    test("requesting a package shows it in preparation, then ready to download", async ({
        page, t,
    }) => {
        test.setTimeout(TAKEOUT_TIMEOUT_MS + 30_000);
        const teacherProfile = new TeacherProfile(page, t);
        // The teacher has never asked for a package, as far as the page
        // first knows: the request button is offered whatever the stack holds.
        await teacherProfile.showTakeoutRequestOnce(null);
        await teacherProfile.openTakeout();

        await expect(teacherProfile.takeoutExport).toContainText(t("takeout_notice_contents"));
        await expect(teacherProfile.takeoutExport).toContainText(t("takeout_notice_participants"));
        await expect(teacherProfile.takeoutDownloadLink).toBeHidden();
        await teacherProfile.takeoutRequestButton("takeout_request").click();

        await expect(teacherProfile.takeoutStatus).toContainText(t("takeout_in_progress"));
        await expect(teacherProfile.takeoutStatus).toContainText(t("takeout_requested_on"));
        await expect(teacherProfile.takeoutRequestButton("takeout_request")).toBeHidden();

        // The page follows the request until the package is ready.
        await expect(teacherProfile.takeoutStatus)
            .toContainText(t("takeout_ready"), { timeout: TAKEOUT_TIMEOUT_MS });
        await expect(teacherProfile.takeoutStatus).toContainText(t("takeout_available_until"));
        await expect(teacherProfile.takeoutStatus).toContainText(t("takeout_size"));
        await expect(teacherProfile.takeoutDownloadLink)
            .toHaveAttribute("href", /^\/takeout\/[^/]+\/download$/);

        const [download] = await Promise.all([
            page.waitForEvent("download"),
            teacherProfile.takeoutDownloadLink.click(),
        ]);
        expect(download.suggestedFilename()).toMatch(/\.zip$/);
        const content = await readFile(await download.path());
        expect(content.length).toBeGreaterThan(0);
        // A zip starts with a local file header, "PK\x03\x04".
        expect(content.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    });
});

test.describe("takeout import", () => {
    test("importing a package shows its summary, which links to the designs", async ({
        page, t, teacherApi,
    }, testInfo) => {
        test.setTimeout(TAKEOUT_TIMEOUT_MS + 30_000);
        const title = uniqueTitle(testInfo, "imported");
        const file = takeoutPackageWithDesign(title);

        const teacherProfile = new TeacherProfile(page, t);
        await teacherProfile.openTakeout();
        await expect(teacherProfile.takeoutImport)
            .toContainText(t("takeout_import_notice_contents"));
        await expect(teacherProfile.startImportButton).toBeDisabled();

        await teacherProfile.chooseImportFile(file);
        await expect(teacherProfile.takeoutImport).toContainText(t("takeout_import_selected_file"));
        await expect(teacherProfile.takeoutImport).toContainText(file.name);
        await expect(teacherProfile.startImportButton).toBeEnabled();
        await teacherProfile.startImportButton.click();

        await expect(teacherProfile.takeoutImportStatus)
            .toContainText(t("takeout_import_completed"), { timeout: TAKEOUT_TIMEOUT_MS });
        await expect(teacherProfile.importSummary).toContainText(t("takeout_import_summary_title"));
        await expect(teacherProfile.importSummary).toContainText(
            `${t("takeout_import_kind_designs")}: ${t("takeout_import_total_imported")}: 1`);
        const item = teacherProfile.importSummaryItem(title);
        await expect(item).toContainText(t("takeout_import_outcome_imported"));
        await expect(teacherProfile.importSummaryDesignsLink(title))
            .toHaveAttribute("href", "/teacher/designs");

        // The design is the teacher's now, private, and the link opens the library.
        await expect.poll(async () => (await designApi.designsTitled(teacherApi, title)).length)
            .toBe(1);
        await teacherProfile.importSummaryDesignsLink(title).click();
        await expectRoute(page, "/designs");
        const designs = new TeacherDesigns(page, t);
        await designs.expectLibraryLoaded();
        await designs.searchBox.fill(title);
        await expect(designs.rowLink(title)).toBeVisible();
    });

    test("a file that is not a zip, or too large, is refused before the upload", async ({
        page, t,
    }, testInfo) => {
        const teacherProfile = new TeacherProfile(page, t);
        // With a limit of 10 bytes, any package is too large.
        await teacherProfile.limitImportSize(10);
        await teacherProfile.openTakeout();

        await teacherProfile.chooseImportFile({
            name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Not a package."),
        });
        await expect(teacherProfile.importFileProblem("takeout_import_file_not_zip")).toBeVisible();
        await expect(teacherProfile.startImportButton).toBeDisabled();

        await teacherProfile.chooseImportFile(
            takeoutPackageWithDesign(uniqueTitle(testInfo, "too large")));
        await expect(teacherProfile.importFileProblem("takeout_import_file_too_large"))
            .toBeVisible();
        await expect(teacherProfile.importFileProblem("takeout_import_file_not_zip")).toBeHidden();
        await expect(teacherProfile.startImportButton).toBeDisabled();
    });
});
