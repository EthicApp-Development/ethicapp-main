// The designs area as a teacher sees it: the library, the create page, the
// viewer and the editor, the React pages `/teacher/designs`,
// `/teacher/designs/new`, `/teacher/designs/:id` and
// `/teacher/designs/:id/edit` (epic #1505, #1561). Old `/home#!/designs...`
// links open them.
//
// Only this module knows URLs and page mechanics. Controls are found by role
// and by the translated text of the catalogs. The React editor shows one
// phase at a time, with every question card open (#1639): a phase is
// selected (`phase.select()`) before its fields are read or written, and a
// card the test folded (`question.fold()`) is opened again
// (`question.open()`). It saves as the teacher types, with no save button:
// `saveChanges()` waits for "Guardado" after the last edit.
import { expect } from "@playwright/test";
import { escapeRegExp } from "./dashboard.js";
import { APP_PATH, currentRoute, startsWith, withQuery } from "./app-routes.js";

// An accessible name that is `text`, after the glyph of an icon without a
// text alternative, if any.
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

    /**
     * Opens the create page with `query`, as `{ caseId }`, once its language
     * has settled (`expectNewDesignLanguageSettled`).
     */
    async openNewDesign(query = {}) {
        await this.page.goto(withQuery(`${APP_PATH}/designs/new`, query));
        await expect(this.titleField).toBeVisible();
        await this.expectNewDesignLanguageSettled();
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

    /**
     * Waits for the editor to load the design, and shows its data ("Datos
     * del diseño"), where the title, the case and the language are.
     */
    async expectEditorLoaded() {
        await expect(this.outline).toBeVisible();
        await this.showDesignData();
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

    /** The share switch of the design titled `title`, in its library row or on its viewer. */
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

    // The case field: a search while the case can change, a read-only field
    // once an activity uses the design.
    get caseField() {
        return this.page.getByRole("textbox", { name: this.t("design_associated_case_label") });
    }

    get caseSearchField() {
        return this.caseField.and(this.page.locator(":not([readonly])"));
    }

    /**
     * The case the form or the editor has selected, by its title: the create
     * page's preview ("Caso elegido" or "Elegido desde la vista del caso"),
     * the link after the editor's "Caso actual", or its locked case field.
     */
    selectedCase(title) {
        const preview = this.casePreview.filter({
            has: this.page.getByRole("heading", { name: title, exact: true }),
        });
        const link = this.page.getByText(this.t("design_associated_case_current"))
            .locator("xpath=..").getByRole("link", { name: startsWith(title) });
        const locked = this.caseField.and(this.page.locator(`[readonly][value^="${title}"]`));
        return preview.or(link).or(locked);
    }

    /** The create page's preview of the chosen case, named by its kicker and title. */
    get casePreview() {
        const kickers = ["design_create_case_chosen", "design_create_case_from_view"]
            .map(key => escapeRegExp(this.t(key))).join("|");
        return this.page.getByRole("region", { name: new RegExp(`^(${kickers}) `) });
    }

    /**
     * Chooses a case on the create page: types `query` in the case search
     * and picks the result whose title is `title`.
     */
    async chooseCase(query, title) {
        await this.caseSearchField.fill(query);
        await this.page.getByRole("option").filter({ hasText: title }).first().click();
        await expect(this.selectedCase(title)).toBeVisible();
    }

    get languageField() {
        return this.page.getByRole("combobox", { name: this.t("language") });
    }

    /**
     * Waits until the create page's language field lists the languages and
     * holds the language the page starts in. While the list or the
     * profile's locale loads, the field is disabled and empty (#1654).
     */
    async expectNewDesignLanguageSettled() {
        await expect.poll(() => this.languageField.locator("option").count()).toBeGreaterThan(1);
        await expect(this.languageField).toBeEnabled();
        await expect(this.languageField).not.toHaveValue("");
    }

    /** The create page's problem summary, before creating. */
    get createProblems() {
        return this.page.getByRole("region", {
            name: new RegExp(`^${escapeRegExp(this.t("design_create_problems_heading_one"))}$`),
        });
    }

    get titleRequiredError() {
        return this.page.getByText(this.t("design_title_required_error"), { exact: true });
    }

    /** Creates the design with the create page's "Crear diseño", in its editor bar. */
    async submitNewDesign() {
        await this.page.getByRole("button", { name: this.t("design_create_submit"), exact: true })
            .first().click();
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

    /** The editor's outline, "Estructura". */
    get outline() {
        return this.page.getByRole("navigation", { name: this.t("design_editor_outline_title") });
    }

    /** Shows the design's data in the editor: its title, case and language. */
    async showDesignData() {
        const designData = startsWith(this.t("design_editor_design_data"));
        await this.outline.getByRole("button", { name: designData }).click();
        await expect(this.titleField).toBeVisible();
    }

    get languageSelect() {
        return this.page.getByRole("combobox", { name: this.t("language") });
    }

    get columnsLockedNote() {
        return this.page.getByRole("note").filter({
            hasText: this.t("design_case_language_locked_note"),
        });
    }

    get addPhaseButton() {
        return iconButton(this.outline, this.t, "add_phase_button_text");
    }

    get designChangedAlert() {
        return this.page.getByRole("alert").filter({
            hasText: this.t("design_editor_changed_text"),
        });
    }

    get reloadStoredDesignButton() {
        return iconButton(this.page, this.t, "design_editor_changed_reload");
    }

    /**
     * The inspector's "Pregunta Í2" tab ("Question I2"), selected while
     * that question is.
     */
    questionTab(code) {
        return this.page.getByRole("tab", {
            name: this.t("design_editor_tab_item", { code }), exact: true,
        });
    }

    /** The editor's phases, in order: their rows in the outline. */
    get phaseRegions() {
        return this.outline.getByRole("button", { name: phaseRowName(this.t) });
    }

    /** The editor bar's save state, which says "Guardado" once saved. */
    get saveState() {
        return this.page.locator("[data-save-status]");
    }

    /**
     * Resolves with the response of the save (PATCH /designs/:id) that the
     * editor sends after the edit just made. The editor saves by itself: a
     * typed change a second after the typing stops, so call this right
     * after the edit.
     */
    attemptSave() {
        return this.page.waitForResponse(response =>
            response.request().method() === "PATCH"
            && /\/designs\/\d+$/.test(new URL(response.url()).pathname));
    }

    /**
     * Waits until the editor has saved every change made so far: its bar
     * says "Guardado", which it only says with nothing left to save.
     */
    async saveChanges() {
        // The bar leaves "Guardado" as soon as a change is made; let the
        // page render the last change before reading it.
        await this.page.evaluate(() => new Promise(resolve => {
            requestAnimationFrame(() => requestAnimationFrame(resolve));
        }));
        await expect(this.saveState)
            .toHaveAttribute("data-save-status", "saved", { timeout: 15_000 });
        await expect(this.saveState).toContainText(this.t("design_editor_saving_saved"));
    }

    /** The editor's message after a save it could not make, `key` of the catalog. */
    saveRefusedMessage(key) {
        return this.page.getByText(this.t(key), { exact: true });
    }

}

// The name of a phase's row in the outline, "Fase 2 · Individual · …", and
// not its "⋯" menu, "Acciones de la fase 2" ("Phase 2 actions" in English).
function phaseRowName(t, number = null) {
    const phase = number === null ? "\\d+" : String(number);
    const pattern = key => escapeRegExp(t(key, { number: "@" })).replace("@", phase);
    const heading = pattern("design_editor_phase_name");
    const menu = pattern("design_editor_phase_menu_label");
    return new RegExp(`^(?!${menu}$)${heading}(?!\\d)`);
}

/** A phase of the viewer or the editor. */
class DesignPhase {
    constructor(designs, number) {
        this.designs = designs;
        this.page = designs.page;
        this.t = designs.t;
        this.number = number;
    }

    // "Fase 2": the viewer's phase is an article named by its heading, and
    // the editor's selected phase a region named "Fase 2 de 3".
    get name() {
        const heading = `${this.t("phase_title_prefix")} ${this.number}`;
        return new RegExp(`^${escapeRegExp(heading)}(?!\\d)`);
    }

    get region() {
        return this.page.getByRole("article", { name: this.name })
            .or(this.page.getByRole("region", { name: this.name }));
    }

    // Viewer

    /** The viewer's entry of the question whose text is `text`. */
    questionRow(text) {
        return this.region.getByRole("listitem").filter({ hasText: text });
    }

    get aiServicesHeading() {
        return this.region.getByRole("heading", { name: this.t("external_services_title") });
    }

    // Editor

    /** The phase's row in the editor's outline. */
    get outlineRow() {
        return this.designs.outline
            .getByRole("button", { name: phaseRowName(this.t, this.number) });
    }

    /** Selects the phase in the editor's outline, which shows it. */
    async select() {
        await this.outlineRow.click();
        await expect(this.outlineRow).toHaveAttribute("aria-current", "true");
        await expect(this.region).toBeVisible();
    }

    // The selected phase's header buttons, named with its number.
    headerButton(key) {
        return this.region.getByRole("button", {
            name: this.t(key, { number: this.number }), exact: true,
        });
    }

    get instructionsField() {
        return this.region.getByRole("textbox", { name: this.t("phase_instructions_title") });
    }

    /** "This phase has instructions" (#1491). */
    get hasInstructionsCheckbox() {
        return this.region.getByRole("checkbox", { name: this.t("phase_has_instructions_label") });
    }

    get addQuestionButton() {
        return iconButton(this.region, this.t, "add_question_button_text");
    }

    /** The question type picker's semantic differential option. */
    get semanticDifferentialOption() {
        return this.region.getByRole("button", {
            name: startsWith(this.t("design_editor_item_type_semantic_differential")),
        });
    }

    async openQuestionTypes() {
        await this.addQuestionButton.click();
        await expect(this.semanticDifferentialOption).toBeVisible();
    }

    async closeQuestionTypes() {
        await this.semanticDifferentialOption.press("Escape");
        await expect(this.semanticDifferentialOption).toBeHidden();
    }

    /** Adds a semantic differential question, from the type picker. */
    async addQuestion() {
        await this.openQuestionTypes();
        await this.semanticDifferentialOption.click();
    }

    async duplicate() {
        await this.select();
        await this.headerButton("design_editor_duplicate_phase_label").click();
    }

    /** Deletes the phase, confirming in the dialog that asks first. */
    async delete() {
        await this.select();
        await this.headerButton("design_editor_delete_phase_label").click();
        const dialog = this.page.getByRole("dialog", {
            name: this.t("design_editor_delete_phase_title", { number: this.number }),
        });
        await dialog.getByRole("button", {
            name: this.t("design_editor_delete_phase_confirm"), exact: true,
        }).click();
        await expect(dialog).toBeHidden();
    }

    async moveDown() {
        await this.select();
        await this.headerButton("design_editor_move_phase_down_label").click();
    }

    async moveUp() {
        await this.select();
        await this.headerButton("design_editor_move_phase_up_label").click();
    }

    /** The editor's question `number` of this phase, once it is selected. */
    question(number) {
        return new DesignQuestion(this, number);
    }

    /** The selected phase's question cards. */
    get questionCards() {
        return this.region.getByRole("article");
    }
}

/** A semantic differential question of a phase in the editor. */
class DesignQuestion {
    constructor(phase, number) {
        this.phase = phase;
        this.page = phase.page;
        this.designs = phase.designs;
        this.t = phase.t;
        this.number = number;
    }

    // "Í2" ("I2" in English), the card's name and the start of its buttons'.
    get code() {
        return this.t("design_editor_item_code", { number: this.number });
    }

    get card() {
        return this.phase.region.getByRole("article", { name: this.code, exact: true });
    }

    // The card's header, which folds and opens it.
    get toggle() {
        return this.card.getByRole("button", {
            name: new RegExp(`^${escapeRegExp(this.code)}(?!\\d)`),
        });
    }

    /** The question's row in the editor's outline, under its selected phase. */
    get outlineRow() {
        return this.designs.outline.getByRole("button", {
            name: new RegExp(`^${escapeRegExp(this.code)}(?!\\d)`),
        });
    }

    /** Waits for the card to be open (the default) or folded. */
    async expectOpen(open = true) {
        await expect(this.toggle).toHaveAttribute("aria-expanded", String(open));
    }

    /** Opens the card, which shows the question's fields. */
    async open() {
        if (await this.toggle.getAttribute("aria-expanded") !== "true") {
            await this.toggle.click();
        }
        await this.expectOpen();
    }

    /** Folds the card to one line: its code, type and text. */
    async fold() {
        if (await this.toggle.getAttribute("aria-expanded") !== "false") {
            await this.toggle.click();
        }
        await this.expectOpen(false);
    }

    // The card's drag handle, named only by its title.
    get dragHandle() {
        return this.card.getByTitle(this.t("design_editor_drag_item", { code: this.code }), {
            exact: true,
        });
    }

    /**
     * Drags the card by its handle onto the upper half of `other`'s card,
     * which places it before. Both must fit in the viewport: a synthetic
     * drag does not scroll the phase area.
     */
    async dragBefore(other) {
        await this.dragHandle.dragTo(other.card, { targetPosition: { x: 24, y: 8 } });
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

    cardButton(key) {
        return this.card
            .getByRole("button", { name: this.t(key, { code: this.code }), exact: true });
    }

    async duplicate() {
        await this.cardButton("design_editor_duplicate_item_label").click();
    }

    // A question that no AI service of the phase receives is deleted at
    // once, without a dialog.
    async delete() {
        await this.cardButton("design_editor_delete_item_label").click();
    }

    async runMenuAction(key) {
        await this.cardButton("design_editor_item_menu_label").click();
        await this.page.getByRole("menuitem", { name: this.t(key), exact: true }).click();
    }

    async moveUp() {
        await this.runMenuAction("design_editor_move_up");
    }

    async moveDown() {
        await this.runMenuAction("design_editor_move_down");
    }
}

/** Replaces the whole text of a rich text field, as a teacher retypes it. */
export async function retype(field, text) {
    await field.click();
    await field.press("ControlOrMeta+a");
    await field.press("Delete");
    await field.pressSequentially(text);
}
