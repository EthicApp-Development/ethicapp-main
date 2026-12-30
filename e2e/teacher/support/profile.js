// The teacher's profile page as a teacher sees it: the React page
// `/teacher/profile` (#1583, epic #1503), with the takeout export (epic
// #1296) and import (epic #1460) sections of #1582. It replaced the
// AngularJS page `/home#!/profile`, which now redirects to it; the tests
// written against the AngularJS page kept their assertions.
import { expect } from "@playwright/test";
import { escapeRegExp } from "./dashboard.js";
import { reactUrl } from "./app-routes.js";

/** The profile page's URL. */
export function profileUrl() {
    return reactUrl("/profile");
}

/**
 * Where the takeout sections are: the profile page. Sub-issue 06 (#1582)
 * ran the takeout tests against a development route through
 * E2E_TAKEOUT_SECTIONS_URL; the profile page mounts them since #1583.
 */
export function takeoutSectionsUrl() {
    return profileUrl();
}

/**
 * Saves the teacher's profile through the API, POST /users/profile, which
 * asks for no reCAPTCHA token since #1583: `profile` as GET /users/profile
 * answers it. An unknown gender is saved as "O", as the page does.
 */
export async function saveProfileThroughApi(teacherApi, profile) {
    const response = await teacherApi.post("/users/profile", {
        data: {
            firstname:        profile.firstname ?? "",
            lastname:         profile.lastname ?? "",
            sex:              profile.sex || "O",
            preferred_locale: profile.preferred_locale,
        },
    });
    if (!response.ok()) {
        throw new Error(
            `POST /users/profile answered ${response.status()}: ${await response.text()}`);
    }
}

// A catalog string with its `{{ placeholders }}` as any text.
function templatePattern(text) {
    const parts = text.split(/\{\{\s*[\w.]+\s*\}\}/);
    return new RegExp(parts.map(escapeRegExp).join(".+"));
}

export class TeacherProfile {
    constructor(page, t) {
        this.page = page;
        this.t = t;
    }

    async open(url = profileUrl()) {
        await this.page.goto(url);
        await expect(this.languageSelect).toBeVisible();
    }

    /** Opens the page that holds the takeout sections. */
    async openTakeout() {
        await this.page.goto(takeoutSectionsUrl());
        await expect(this.takeoutExport).toBeVisible();
        await expect(this.takeoutImport).toBeVisible();
    }

    // Profile

    /** The name shown beside the avatar, "Nombre Apellido". */
    displayName(name) {
        return this.page.getByRole("main").getByText(name, { exact: true });
    }

    /** The role under the name, "Profesor". */
    get roleLabel() {
        return this.page.getByRole("main").getByText(this.t("teacher"), { exact: true });
    }

    get avatarInput() {
        return this.page.getByLabel(this.t("change_profile_photo"));
    }

    get firstnameField() {
        return this.page.getByRole("textbox", { name: this.t("firstname"), exact: true });
    }

    get lastnameField() {
        return this.page.getByRole("textbox", { name: this.t("lastname"), exact: true });
    }

    get genderSelect() {
        return this.page.getByRole("combobox", { name: this.t("gender") });
    }

    get languageSelect() {
        return this.page.getByRole("combobox", { name: this.t("preferred_language") });
    }

    get saveButton() {
        return this.page.getByRole("button", { name: this.t("save_profile"), exact: true });
    }

    // Password reset

    /** "Te enviaremos un enlace … a <email>." */
    passwordNotice(email) {
        return this.page.getByText(`${this.t("password_reset_notice")} ${email}.`);
    }

    get changePasswordButton() {
        return this.page.getByRole("button", { name: this.t("change_password"), exact: true });
    }

    /** The dialog that asks to confirm the password reset email. */
    get passwordResetDialog() {
        return this.page.getByRole("dialog").filter({
            has: this.page.getByRole("heading", { name: this.t("change_password"), exact: true }),
        });
    }

    passwordResetMessage(email) {
        return this.passwordResetDialog
            .getByText(`${this.t("password_reset_modal_message")} ${email}.`);
    }

    get passwordResetCancel() {
        return this.passwordResetDialog
            .getByRole("button", { name: this.t("cancel"), exact: true });
    }

    get passwordResetConfirm() {
        return this.passwordResetDialog
            .getByRole("button", { name: this.t("accept"), exact: true });
    }

    /**
     * Answers the password reset request (POST /api/auth/forgot) itself, so
     * no email is sent, and resolves with the requests it answered.
     */
    async interceptPasswordReset() {
        const requests = [];
        const isReset = url => new URL(url).pathname === "/api/auth/forgot";
        await this.page.route(isReset, async (route) => {
            requests.push(route.request().postDataJSON());
            await route.fulfill({ json: { success: true } });
        });
        return requests;
    }

    /** A toast or notice of the page, by its text. */
    message(key) {
        return this.page.getByText(this.t(key), { exact: true });
    }

    // Takeout export, "Descargar mis datos"

    get takeoutExport() {
        return this.page.getByRole("region", { name: this.t("takeout_title") });
    }

    /** The request button, by its catalog key ("takeout_request"). */
    takeoutRequestButton(key = "takeout_request") {
        return this.takeoutExport.getByRole("button", { name: this.t(key), exact: true });
    }

    /** The export's status line, polite live region. */
    get takeoutStatus() {
        return this.takeoutExport.getByRole("status");
    }

    get takeoutDownloadLink() {
        return this.takeoutExport.getByRole("link", { name: this.t("takeout_download") });
    }

    /**
     * Makes the export's first status read (GET /takeout) answer
     * `request`, null for a teacher who never asked for a package; later
     * reads are the server's.
     */
    async showTakeoutRequestOnce(request) {
        let answered = false;
        await this.page.route(url => new URL(url).pathname === "/takeout", async (route) => {
            if (answered || route.request().method() !== "GET") {
                await route.fallback();
                return;
            }
            answered = true;
            await route.fulfill({ json: { request } });
        });
    }

    // Takeout import, "Importar mis datos"

    get takeoutImport() {
        return this.page.getByRole("region", { name: this.t("takeout_import_title") });
    }

    get takeoutImportStatus() {
        return this.takeoutImport.getByRole("status");
    }

    get chooseImportFileButton() {
        return this.takeoutImport
            .getByRole("button", { name: this.t("takeout_import_choose_file") });
    }

    get startImportButton() {
        return this.takeoutImport.getByRole("button", { name: this.t("takeout_import_start") });
    }

    /** Picks `file` (`{ name, mimeType, buffer }`) in the file chooser. */
    async chooseImportFile(file) {
        const [chooser] = await Promise.all([
            this.page.waitForEvent("filechooser"),
            this.chooseImportFileButton.click(),
        ]);
        await chooser.setFiles(file);
    }

    /** The alert about the chosen file, `key` of the catalog. */
    importFileProblem(key) {
        return this.takeoutImport.getByRole("alert")
            .filter({ hasText: templatePattern(this.t(key)) });
    }

    /** The summary of a completed import. */
    get importSummary() {
        return this.takeoutImport
            .getByRole("heading", { name: this.t("takeout_import_summary_title") })
            .locator("xpath=..");
    }

    /** The summary's row of the item titled `title`. */
    importSummaryItem(title) {
        return this.takeoutImport.getByRole("listitem").filter({ hasText: title });
    }

    /** The summary row's link to the designs library. */
    importSummaryDesignsLink(title) {
        return this.importSummaryItem(title)
            .getByRole("link", { name: this.t("takeout_import_see_designs") });
    }

    /**
     * Makes the import's status reads (GET /takeout/imports/latest) answer
     * with `maxBytes` as the package size limit; the rest is the server's.
     */
    async limitImportSize(maxBytes) {
        await this.page.route(url => new URL(url).pathname === "/takeout/imports/latest",
            async (route) => {
                let response;
                let body;
                try {
                    response = await route.fetch();
                    body = await response.json();
                } catch {
                    // The test ended, or the page left, while the status loaded.
                    return;
                }
                await route.fulfill({ response, json: { ...body, maxBytes } });
            });
    }
}
