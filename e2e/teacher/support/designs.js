// The designs area as a teacher sees it: the library, the create page, the
// viewer and the editor. Today these are the AngularJS pages `#!/designs`,
// `#!/designs/new`, `#!/designs/:id` and `#!/designs/:id/edit` (epic #966);
// sub-issue 13 of epic #1505 points this helper at their React routes.
//
// Only this module knows URLs and page mechanics. Controls are found by role
// and by the translated text of the catalogs wherever the pages expose them;
// where today's AngularJS pages give a control no accessible name (the
// editor's phase icons, the question cards, the poles), the locator is kept
// here, so the specs do not change when the pages do.
import { expect } from "@playwright/test";
import { escapeRegExp } from "./dashboard.js";

// AngularJS routes, under `/home#!`.
const APP_PATH = "/home#!";

function withQuery(path, query = {}) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== "") {
            params.set(key, String(value));
        }
    }
    const search = params.toString();
    return search ? `${path}?${search}` : path;
}

// The route's path and query of the current URL: the AngularJS app keeps
// them in the hash, after "#!".
function currentRoute(page) {
    const url = new URL(page.url());
    const route = url.hash.startsWith("#!") ? url.hash.slice(2) : url.pathname + url.search;
    const [path, search = ""] = route.split("?");
    return { path, params: new URLSearchParams(search) };
}

function startsWith(text) {
    return new RegExp(`^${escapeRegExp(text)}`);
}

// An accessible name that is `text`, after the glyph of an icon without a
// text alternative, as many of today's buttons have.
function iconName(text) {
    return new RegExp(`^[^\\p{L}\\p{N}]*${escapeRegExp(text)}$`, "u");
}

// The button in `scope` named by the catalog's `key`, after its icon.
function iconButton(scope, t, key) {
    return scope.getByRole("button", { name: iconName(t(key)) });
}

export class TeacherDesigns {
    constructor(page, t) {
        this.page = page;
        this.t = t;
    }

    // Navigation

    /**
     * Opens the library with `query`: `{ tab, q, status }`, as the URL
     * keeps them ("mine", the default tab, has no `tab`).
     */
    async openLibrary(query = {}) {
        await this.page.goto(withQuery(`${APP_PATH}/designs`, query));
        await this.expectLibraryLoaded();
    }

    /** Opens the create page with `query`, as `{ caseId }`. */
    async openNewDesign(query = {}) {
        await this.page.goto(withQuery(`${APP_PATH}/designs/new`, query));
        await expect(this.titleField).toBeVisible();
    }

    /** Opens the viewer of design `id`. */
    async openDesign(id) {
        await this.page.goto(`${APP_PATH}/designs/${id}`);
        await expect(this.viewerHeading).toBeVisible();
    }

    /** Opens the editor of design `id`, once it has loaded the design. */
    async openEditor(id) {
        await this.page.goto(`${APP_PATH}/designs/${id}/edit`);
        await this.expectEditorLoaded();
    }

    async expectLibraryLoaded() {
        await expect(this.page.getByRole("main")
            .getByRole("heading", { level: 2, name: this.t("designs_page_title") })).toBeVisible();
        // The tabs show their counts once the designs have loaded.
        await expect(this.tab("designs_tab_mine")).toHaveAccessibleName(/\d+$/);
    }

    async expectEditorLoaded() {
        await expect(this.titleField).toBeVisible();
        await expect(this.phase(1).region).toBeVisible();
    }

    /** The library's state in the URL: `{ tab, q, status }`, null when absent. */
    libraryQuery() {
        const { path, params } = currentRoute(this.page);
        if (path !== "/designs") {
            return null;
        }
        return { tab: params.get("tab"), q: params.get("q"), status: params.get("status") };
    }

    /** Waits for the URL to be the library with exactly this state. */
    async expectLibraryQuery({ tab = null, q = null, status = null } = {}) {
        await expect.poll(() => this.libraryQuery()).toEqual({ tab, q, status });
    }

    /** The id of the design whose viewer or editor is open, else null. */
    openDesignId() {
        const match = currentRoute(this.page).path.match(/^\/designs\/(\d+)(\/edit)?$/);
        return match ? Number(match[1]) : null;
    }

    async expectViewerOf(id) {
        await expect.poll(() => currentRoute(this.page).path).toBe(`/designs/${id}`);
        await expect(this.viewerHeading).toBeVisible();
    }

    async expectEditorOf(id) {
        await expect.poll(() => currentRoute(this.page).path).toBe(`/designs/${id}/edit`);
        await this.expectEditorLoaded();
    }

    /** Waits for the editor of a design just created, and returns its id. */
    async expectEditorOfNewDesign() {
        await expect.poll(() => currentRoute(this.page).path).toMatch(/^\/designs\/\d+\/edit$/);
        await this.expectEditorLoaded();
        return this.openDesignId();
    }

    /** Waits for the launch wizard, opened for design `id`. */
    async expectLaunchWizardFor(id) {
        await expect.poll(() => currentRoute(this.page).path).toBe(`/activities/new/${id}`);
    }

    // Library

    get tabs() {
        return this.page.getByRole("navigation", { name: this.t("designs_tabs_label") });
    }

    /** A tab's link, by its catalog key ("designs_tab_mine"). */
    tab(key) {
        return this.tabs.getByRole("link", { name: startsWith(this.t(key)) });
    }

    /** Waits for the tab to show `count` designs. */
    async expectTabCount(key, count) {
        await expect(this.tab(key)).toHaveAccessibleName(`${this.t(key)} ${count}`);
    }

    async selectTab(key) {
        await this.tab(key).click();
        await expect(this.tab(key)).toHaveAttribute("aria-current", "page");
    }

    get searchBox() {
        return this.page.getByRole("searchbox", { name: this.t("designs_search_label") });
    }

    get sharedSearchBox() {
        return this.page.getByRole("searchbox", { name: this.t("designs_shared_search_label") });
    }

    /** A status filter chip, by its catalog key ("designs_filter_errors"). */
    statusChip(key) {
        return this.page.getByRole("group", { name: this.t("designs_filters_label") })
            .getByRole("button", { name: startsWith(this.t(key)) });
    }

    /** The library row of the design titled `title`. */
    row(title) {
        return this.page.getByRole("row").filter({
            has: this.page.getByRole("link", { name: title, exact: true }),
        });
    }

    /** The link that opens the design titled `title` from its row. */
    rowLink(title) {
        return this.row(title).getByRole("link", { name: title, exact: true });
    }

    /** The row's sharing switch. */
    shareSwitch(title) {
        return this.page.getByRole("switch", {
            name: `${this.t("designs_share_switch_label")}: ${title}`, exact: true,
        });
    }

    /** The row's one visible action, by its catalog key ("designs_action_edit"). */
    rowAction(title, key) {
        return this.row(title).getByRole("button", { name: this.t(key), exact: true });
    }

    /**
     * Opens the row's "More actions" menu and returns its entry `key`
     * ("designs_action_duplicate"). An entry's name may go on with the
     * reason it is disabled.
     */
    async openRowMenu(title, key) {
        await this.page.getByRole("button", {
            name: `${this.t("designs_more_actions")}: ${title}`, exact: true,
        }).click();
        return this.page.getByRole("menuitem", { name: startsWith(this.t(key)) });
    }

    /** Runs the row's menu entry `key`. */
    async runRowMenuAction(title, key) {
        await (await this.openRowMenu(title, key)).click();
    }

    /** The notice after an action, found by its message. */
    notice(message) {
        return this.page.getByRole("status").filter({ hasText: message });
    }

    /** A link of the notice, by its catalog key ("designs_notice_edit_copy"). */
    noticeAction(message, key) {
        return this.notice(message).getByRole("button", { name: this.t(key), exact: true });
    }

    /**
     * Makes the page's designs list (GET /designs) show design `designId`,
     * a public design of the signed-in teacher's, as shared by another
     * teacher named `authorName`. The development seed has a single teacher;
     * everything else in the answer, and every other request, is the
     * server's.
     */
    async showAsSharedByAnotherTeacher(designId, authorName) {
        await this.page.route(/\/designs(\?.*)?$/, async route => {
            const request = route.request();
            if (request.method() !== "GET" || new URL(request.url()).pathname !== "/designs") {
                await route.fallback();
                return;
            }
            const response = await route.fetch();
            const body = await response.json();
            for (const design of body?.result ?? []) {
                if (design.id === designId) {
                    Object.assign(design, { userOwned: false, authorName, importable: true });
                }
            }
            await route.fulfill({ response, json: body });
        });
    }

    /** The "Import" button of a row of "Shared by others". */
    importButton(title) {
        return this.page.getByRole("button", {
            name: `${this.t("designs_action_import")}: ${title}`, exact: true,
        });
    }

    /** The "View copy" link of a shared design the teacher imported. */
    viewCopyLink(title) {
        return this.page.getByRole("link", {
            name: `${this.t("designs_view_copy")}: ${title}`, exact: true,
        });
    }

    /** The delete confirmation for the design titled `title`. */
    deleteDialog(title) {
        return this.page.getByRole("dialog", {
            name: this.t("designs_delete_dialog_title", { title }), exact: true,
        });
    }

    /**
     * The dialog that asks to publish a design's private case before
     * sharing the design.
     */
    get casePublicationDialog() {
        return this.page.getByRole("dialog").filter({
            has: this.page.getByRole("heading", {
                name: this.t("case_publication_settings_modal_title"), exact: true,
            }),
        });
    }

    /** Closes the case publication dialog without publishing. */
    async cancelCasePublication() {
        // The dialog's close button and its footer button are both "Cancel".
        await this.casePublicationDialog
            .getByRole("button", { name: this.t("cancel"), exact: true }).last().click();
    }

    /** Makes the case public in the dialog, which then shares the design. */
    async publishCaseAndShare() {
        const dialog = this.casePublicationDialog;
        await dialog.getByRole("combobox", { name: this.t("visibility") })
            .selectOption({ label: this.t("visibility_public") });
        await dialog.getByRole("button", { name: this.t("save_and_publish_design") }).click();
    }

    // Create page

    get titleField() {
        return this.page.getByRole("textbox", { name: this.t("design_title_input_label") });
    }

    get caseSearchField() {
        return this.page.getByRole("textbox", { name: this.t("design_associated_case_label") });
    }

    /** The case the form or the editor has selected, by its title. */
    selectedCase(title) {
        return this.page.getByText(this.t("design_associated_case_current"))
            .locator("xpath=..").getByRole("link", { name: startsWith(title) });
    }

    get noCaseNote() {
        return this.page.getByText(this.t("design_no_case_associated"), { exact: true });
    }

    get titleRequiredError() {
        return this.page.getByText(this.t("design_title_required_error"), { exact: true });
    }

    /** Submits the create form. */
    async submitNewDesign() {
        await this.page.getByRole("button", { name: this.t("next"), exact: true }).click();
    }

    // Viewer

    // The heading's icon has no text alternative, and its glyph comes
    // before the text in the accessible name.
    get viewerHeading() {
        return this.page.getByRole("heading", {
            level: 2, name: new RegExp(`${escapeRegExp(this.t("view_design_title"))}: `),
        });
    }

    async expectViewerTitle(title) {
        await expect(this.viewerHeading).toHaveAccessibleName(new RegExp(
            `${escapeRegExp(`${this.t("view_design_title")}: ${title}`)}$`));
    }

    get launchButton() {
        return iconButton(this.page, this.t, "launch_activity_button_text");
    }

    get editButton() {
        return iconButton(this.page, this.t, "edit");
    }

    /**
     * Phase `number` of the viewer or the editor, with what the tests read
     * and do in it.
     */
    phase(number) {
        return new DesignPhase(this, number);
    }

    // Editor

    get languageSelect() {
        return this.page.getByRole("combobox", { name: this.t("language") });
    }

    get columnsLockedNote() {
        return this.page.getByRole("note").filter({
            hasText: this.t("design_case_language_locked_note"),
        });
    }

    get addPhaseButton() {
        return iconButton(this.page, this.t, "add_phase_button_text");
    }

    get designChangedAlert() {
        return this.page.getByRole("alert").filter({
            hasText: this.t("design_editor_changed_text"),
        });
    }

    get reloadStoredDesignButton() {
        return iconButton(this.page, this.t, "design_editor_changed_reload");
    }

    /** The editor's phases, in order. */
    get phaseRegions() {
        return this.page.getByRole("tabpanel");
    }

    /**
     * Asks the editor to save, and resolves with the save's response
     * (PATCH /designs/:id). Today a teacher saves with "Save design".
     */
    async attemptSave() {
        const saved = this.page.waitForResponse(response =>
            response.request().method() === "PATCH"
            && /\/designs\/\d+$/.test(new URL(response.url()).pathname));
        await iconButton(this.page, this.t, "save_design_button_text").click();
        return saved;
    }

    /** Saves the editor's changes, and waits until the editor says so. */
    async saveChanges() {
        const response = await this.attemptSave();
        expect(response.status(), await response.text()).toBe(200);
        const complete = this.t("save_design_success");
        const incomplete = this.t("save_design_success_incomplete", { count: "@" }).split("@")[0];
        await expect(this.page.getByText(new RegExp(
            `^(${escapeRegExp(complete)}|${escapeRegExp(incomplete)})`)).first()).toBeVisible();
    }

    /** The editor's message after a save it could not make, `key` of the catalog. */
    saveRefusedMessage(key) {
        return this.page.getByText(this.t(key), { exact: true });
    }

    /** Accepts the browser's confirmation that the next action asks for. */
    acceptNextConfirmation() {
        this.page.once("dialog", dialog => dialog.accept());
    }
}

/** A phase of the viewer or the editor. */
class DesignPhase {
    constructor(designs, number) {
        this.designs = designs;
        this.page = designs.page;
        this.t = designs.t;
        this.number = number;
    }

    // Each phase is an accordion panel named by its heading, "Phase 2",
    // which the editor's icon glyphs follow.
    get name() {
        const heading = `${this.t("phase_title_prefix")} ${this.number}`;
        return new RegExp(`^${escapeRegExp(heading)}(?!\\d)`);
    }

    get region() {
        return this.page.getByRole("tabpanel", { name: this.name });
    }

    get heading() {
        return this.page.getByRole("tab", { name: this.name });
    }

    // Viewer

    /** The viewer's row of the question whose text is `text`. */
    questionRow(text) {
        return this.region.getByRole("row").filter({ hasText: text });
    }

    get aiServicesHeading() {
        return this.region.getByRole("heading", { name: this.t("external_services_title") });
    }

    // Editor

    get instructionsField() {
        return this.region.getByRole("textbox", { name: this.t("phase_instructions_title") });
    }

    get addQuestionButton() {
        return iconButton(this.region, this.t, "add_question_button_text");
    }

    // The phase's icons have no accessible name today.
    async duplicate() {
        await this.heading.locator(".fa-copy").click();
    }

    async delete() {
        this.designs.acceptNextConfirmation();
        await this.heading.locator(".fa-trash").click();
    }

    // The phase's own mover is the last one of its panel, after its questions'.
    async moveDown() {
        await this.region.locator("item-mover").last().locator(".fa-caret-down").click();
    }

    async moveUp() {
        await this.region.locator("item-mover").last().locator(".fa-caret-up").click();
    }

    /** The editor's question `number` of this phase. */
    question(number) {
        return new DesignQuestion(this, number);
    }

    get questionCards() {
        return this.region.locator("sd-item-editor");
    }
}

/** A semantic differential question of a phase in the editor. */
class DesignQuestion {
    constructor(phase, number) {
        this.phase = phase;
        this.designs = phase.designs;
        this.t = phase.t;
        this.number = number;
    }

    get card() {
        return this.phase.questionCards.nth(this.number - 1);
    }

    get textField() {
        return this.card.getByRole("textbox", { name: this.t("questionText") });
    }

    get leftPoleField() {
        return this.card.getByPlaceholder(this.t("left"), { exact: true });
    }

    get rightPoleField() {
        return this.card.getByPlaceholder(this.t("right"), { exact: true });
    }

    async duplicate() {
        await iconButton(this.card, this.t, "duplicate_item_button_text").click();
    }

    async delete() {
        this.designs.acceptNextConfirmation();
        await iconButton(this.card, this.t, "delete_item_button_text").click();
    }

    async moveUp() {
        await this.card.locator("item-mover .fa-caret-up").click();
    }

    async moveDown() {
        await this.card.locator("item-mover .fa-caret-down").click();
    }
}

/** Replaces the whole text of a rich text field, as a teacher retypes it. */
export async function retype(field, text) {
    await field.click();
    await field.press("ControlOrMeta+a");
    await field.press("Delete");
    await field.pressSequentially(text);
}
