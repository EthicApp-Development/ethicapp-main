// The case view as a teacher sees it: the React view `/teacher/cases/:id`
// (#1606, epic #1504), which the old `/home#!/cases/:id` redirects to, with
// its tabs: the case text, its material, one per AI analysis (#651, #1605)
// and its rights.
//
// Only this module knows the view's URL and mechanics. Controls are found by
// role and by the translated text of the catalogs.
import { expect } from "@playwright/test";
import { escapeRegExp } from "./dashboard.js";
import { currentRoute, openFresh, reactUrl, startsWith } from "./app-routes.js";

/** The URL of case `id`'s view. */
export function caseViewUrl(id) {
    return reactUrl(`/cases/${id}`);
}

export class TeacherCaseView {
    constructor(page, t) {
        this.page = page;
        this.t = t;
    }

    get main() {
        return this.page.getByRole("main");
    }

    // Navigation

    /** Opens the view of case `id` and waits for its title. */
    async open(id) {
        await openFresh(this.page, caseViewUrl(id));
        await expect(this.heading).toBeVisible();
    }

    /** Opens the view of a case it cannot show (`id` need not be a number). */
    async openMissing(id) {
        await openFresh(this.page, caseViewUrl(id));
        await expect(this.backLink).toBeVisible();
    }

    /** Waits for the browser to be on the view of case `id`, with its title. */
    async expectViewOf(id, title) {
        await expect.poll(() => currentRoute(this.page).path).toBe(`/cases/${id}`);
        await expect(this.heading).toHaveText(title);
    }

    /** "← Cases", back to the list as the teacher left it. */
    get backLink() {
        return this.main.getByRole("link", { name: this.t("cases_page_title"), exact: true });
    }

    /** The case's title. */
    get heading() {
        return this.main.getByRole("heading", { level: 2 });
    }

    /** The line under the title: the authors and the creation date. */
    get byline() {
        return this.heading.locator("xpath=following-sibling::*[1]");
    }

    /** The message that the case cannot be shown, by its catalog key. */
    loadError(key) {
        return this.page.getByRole("alert").filter({ hasText: this.t(key) });
    }

    // Actions

    /** An action of the head, a button or a link, by its catalog key. */
    action(key) {
        const name = this.t(key);
        return this.main.getByRole("button", { name, exact: true })
            .or(this.main.getByRole("link", { name, exact: true }));
    }

    /** "New design with this case". */
    get newDesignLink() {
        return this.main
            .getByRole("link", { name: this.t("cases_new_design_action"), exact: true });
    }

    /** The "⋯" button of the head. */
    get menuButton() {
        return this.main.getByRole("button", { name: this.t("cases_more_actions"), exact: true });
    }

    /** Opens the "⋯" menu and returns its entries. */
    async openMenu() {
        await this.menuButton.click();
        const entries = this.page.getByRole("menuitem");
        await expect(entries.first()).toBeVisible();
        return entries;
    }

    /** An entry of the open menu, by its catalog key. */
    menuEntry(key) {
        return this.page.getByRole("menuitem", { name: startsWith(this.t(key)) });
    }

    async runMenuAction(key) {
        await this.openMenu();
        await this.menuEntry(key).click();
    }

    /** Waits for the open menu's entries to be, in order, these catalog keys. */
    async expectMenuEntries(keys) {
        const entries = this.page.getByRole("menuitem");
        await expect(entries).toHaveCount(keys.length);
        for (const [index, key] of keys.entries()) {
            await expect(entries.nth(index)).toHaveAccessibleName(startsWith(this.t(key)));
        }
    }

    /** Waits for the menu entry `key` to be disabled, saying `reason`. */
    async expectMenuEntryDisabled(key, reason) {
        const entry = this.menuEntry(key);
        await expect(entry).toHaveAttribute("aria-disabled", "true");
        await expect(entry).toContainText(reason);
    }

    /** "Open PDF" of the open menu (#1641), a link to the case's PDF. */
    get openPdfEntry() {
        return this.menuEntry("case_view_open_pdf");
    }

    /**
     * Chooses "Open PDF" in the open menu and waits for the new tab it opens
     * to request the PDF. Resolves with the path the tab requested and the
     * status the server answered; the tab is closed.
     */
    async openPdfFromMenu() {
        const context = this.page.context();
        // The new tab's first request is issued before its frame exists, so
        // Playwright has no frame for it; a request of this page's own
        // frames (the case text's PDF frame) has one.
        const outsideThisPage = req => {
            try {
                return req.frame().page() !== this.page;
            } catch {
                return true;
            }
        };
        const request = context.waitForEvent("request", req => req.isNavigationRequest()
            && outsideThisPage(req));
        const opened = context.waitForEvent("page");
        await this.openPdfEntry.click();
        const tab = await opened;
        const pdfRequest = await request;
        const response = await pdfRequest.response();
        await tab.close();
        return { path: new URL(pdfRequest.url()).pathname, status: response?.status() ?? null };
    }

    async closeMenu() {
        await this.page.keyboard.press("Escape");
        await expect(this.page.getByRole("menuitem")).toHaveCount(0);
    }

    /** A short-lived message after an action, by its text. */
    message(text) {
        return this.page.getByText(text, { exact: true });
    }

    /** The dialog that asks before deleting the case titled `title`. */
    deleteDialog(title) {
        return this.page.getByRole("dialog", {
            name: this.t("cases_delete_dialog_title", { title }), exact: true,
        });
    }

    // Facts

    /** The case's facts, as chips. */
    get facts() {
        return this.main.getByRole("list", { name: this.t("case_view_facts_label") })
            .getByRole("listitem");
    }

    /** Waits for the chips to say, in order, these texts. */
    async expectFacts(texts) {
        await expect(this.facts).toHaveText(texts);
    }

    /** "Where it is used". */
    get uses() {
        return this.main.getByRole("region", { name: this.t("case_view_uses_label") });
    }

    /** A design of "Where it is used", a link by its title. */
    useLink(title) {
        return this.uses.getByRole("link", { name: title, exact: true });
    }

    // Tabs

    get tabList() {
        return this.main.getByRole("tablist", { name: this.t("case_analysis_tabs_label") });
    }

    get tabs() {
        return this.tabList.getByRole("tab");
    }

    /** A tab, by its title, which starts its accessible name. */
    tab(title) {
        return this.tabList.getByRole("tab", { name: startsWith(title) });
    }

    get caseTextTab() {
        return this.tab(this.t("case_analysis_tab_case_text"));
    }

    get materialTab() {
        return this.tab(this.t("case_view_tab_material"));
    }

    get rightsTab() {
        return this.tab(this.t("case_view_tab_rights"));
    }

    /** Waits for the tabs to be, in order, titled by these texts. */
    async expectTabs(titles) {
        await expect(this.tabs).toHaveCount(titles.length);
        for (const [index, title] of titles.entries()) {
            await expect(this.tabs.nth(index)).toHaveAccessibleName(startsWith(title));
        }
    }

    /** Opens a tab and waits for it to be selected. */
    async selectTab(tab) {
        await tab.click();
        await expect(tab).toHaveAttribute("aria-selected", "true");
    }

    /** The panel on screen. */
    get panel() {
        return this.main.getByRole("tabpanel").filter({ visible: true });
    }

    // The case text

    /** The rendered page `number` of the case text. */
    renderedPage(number) {
        return this.main.getByRole("img", {
            name: this.t("ethical_cases_document_page_alt", { page: number }), exact: true,
        });
    }

    get renderedPages() {
        const alt = escapeRegExp(this.t("ethical_cases_document_page_alt", { page: "@" }));
        return this.main.getByRole("img", { name: new RegExp(`^${alt.replace("@", "\\d+")}$`) });
    }

    /** The note shown while the PDF is being rendered. */
    get processingNote() {
        return this.main.getByText(this.t("ethical_cases_document_processing_wait"));
    }

    /**
     * The PDF the case text falls back to while its pages are not rendered:
     * the frame of the shared case document viewer (frontend-shared/), named
     * as the case's document.
     */
    get embeddedPdf() {
        const title = this.t("ethical_cases_document_viewer_title");
        return this.main.locator("iframe")
            .and(this.main.getByTitle(title, { exact: true }))
            .filter({ visible: true });
    }

    get openPdfLink() {
        return this.main.getByRole("link", { name: startsWith(this.t("case_view_open_pdf")) });
    }

    // The material

    /** The link of an attached document, by its name. */
    documentLink(name) {
        return this.panel.getByRole("link", { name: new RegExp(escapeRegExp(name)) });
    }

    // Analyses

    /** The tab of an analysis, by its title. */
    analysisTab(title) {
        return this.tab(title);
    }

    /** Waits for an analysis tab to say its status, by the status's catalog key. */
    async expectAnalysisStatus(title, statusKey) {
        await expect(this.analysisTab(title)).toHaveAccessibleName(
            new RegExp(`^${escapeRegExp(title)}.*${escapeRegExp(this.t(statusKey))}`));
    }

    get addAnalysisButton() {
        return this.main
            .getByRole("button", { name: this.t("case_analysis_add_action"), exact: true });
    }

    get removeAnalysisButton() {
        return this.panel
            .getByRole("button", { name: this.t("case_analysis_remove_action"), exact: true });
    }

    get addAnalysisDialog() {
        return this.page
            .getByRole("dialog", { name: this.t("case_analysis_add_title"), exact: true });
    }

    /** Chooses the services labelled `labels` in the "Add analysis" dialog and adds them. */
    async addAnalyses(labels) {
        await this.addAnalysisButton.click();
        const dialog = this.addAnalysisDialog;
        await expect(dialog).toBeVisible();
        for (const label of labels) {
            await dialog.getByRole("checkbox", { name: startsWith(label) }).check();
        }
        await dialog.getByRole("button", { name: this.t("case_analysis_add_confirm"), exact: true })
            .click();
        await expect(dialog).toBeHidden();
    }

    /** The dialog that asks before removing the analysis titled `title`. */
    removeAnalysisDialog(title) {
        return this.page.getByRole("dialog", {
            name: this.t("case_analysis_remove_title", { title }), exact: true,
        });
    }

    /** Removes the open analysis, confirming in its dialog. */
    async removeAnalysis(title) {
        await this.removeAnalysisButton.click();
        const dialog = this.removeAnalysisDialog(title);
        await expect(dialog).toContainText(this.t("case_analysis_remove_body"));
        await dialog
            .getByRole("button", { name: this.t("case_analysis_remove_confirm"), exact: true })
            .click();
        await expect(dialog).toBeHidden();
    }

    /** A heading of the open panel, by its text. */
    panelHeading(text) {
        return this.panel.getByRole("heading", { name: text, exact: true });
    }
}
