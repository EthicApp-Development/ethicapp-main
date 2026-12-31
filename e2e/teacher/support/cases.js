// The Cases page as a teacher sees it: the React case library
// `/teacher/cases` (#1604, epic #1504), the port of the AngularJS page
// `/home#!/cases` (epic #1008), which now redirects to it. Its tabs are "My
// cases", "Shared by others" and "Archived", with the filters of "My cases"
// in the query (`?tab=`, `?status=`, `?q=`). The port changed `casesUrl`
// only: the tests kept their assertions.
//
// Only this module knows the page's URL and mechanics. Controls are found by
// role and by the translated text of the catalogs. A row is found by its
// case's title link, unique to the test.
import { expect } from "@playwright/test";
import { currentRoute, openFresh, queryOf, reactUrl, startsWith } from "./app-routes.js";

// The page's route and the keys of its state in the query.
const CASES_ROUTE = "/cases";
const QUERY_KEYS = ["tab", "status", "q"];

/** The Cases page's URL with `query`: `{ tab, status, q }`. */
export function casesUrl(query = {}) {
    return reactUrl(CASES_ROUTE, query);
}

// The catalog keys of the tabs, by their `?tab=` value ("mine" has none).
export const CASE_TAB_KEYS = Object.freeze({
    mine:     "cases_tab_mine",
    shared:   "cases_tab_shared",
    archived: "cases_tab_archived",
});

// The catalog keys of the status chips of "My cases", by their `?status=`
// value ("all" has none).
export const CASE_FILTER_KEYS = Object.freeze({
    "all":       "cases_filter_all",
    "ready":     "cases_filter_ready",
    "in-use":    "cases_filter_in_use",
    "shared":    "cases_filter_shared",
    "pdf-error": "cases_filter_pdf_error",
});

export class TeacherCases {
    constructor(page, t) {
        this.page = page;
        this.t = t;
    }

    // Navigation

    /** Opens the page with `query`: `{ tab, status, q }`, as the URL keeps them. */
    async open(query = {}) {
        await openFresh(this.page, casesUrl(query));
        await this.expectLoaded();
        await this.expectQuery(query);
    }

    /** Waits for the page's heading and its cases. */
    async expectLoaded() {
        await expect(this.heading).toBeVisible();
        // The tabs show their counts once the cases have loaded.
        await expect(this.tab("mine")).toHaveAccessibleName(/\d+$/);
    }

    get heading() {
        return this.page.getByRole("main")
            .getByRole("heading", { level: 2, name: this.t("cases_page_title") });
    }

    /** Whether the browser is on the Cases page. */
    isOpen() {
        return currentRoute(this.page).path === CASES_ROUTE;
    }

    /** The page's state in the URL, `{ tab, status, q }`, null when absent. */
    query() {
        const { path, params } = currentRoute(this.page);
        return path === CASES_ROUTE ? queryOf(params, QUERY_KEYS) : null;
    }

    /** Waits for the URL to be the page with exactly this state. */
    async expectQuery({ tab = null, status = null, q = null } = {}) {
        await expect.poll(() => this.query()).toEqual({ tab, status, q });
    }

    // Head

    get newCaseButton() {
        return this.page.getByRole("main")
            .getByRole("button", { name: this.t("cases_new"), exact: true });
    }

    get importSharedButton() {
        return this.page.getByRole("main")
            .getByRole("button", { name: this.t("cases_import_shared"), exact: true });
    }

    get designLink() {
        return this.page.getByRole("main")
            .getByRole("link", { name: startsWith(this.t("cases_page_design_link")) });
    }

    // Tabs

    get tabs() {
        return this.page.getByRole("navigation", { name: this.t("cases_tabs_label") });
    }

    /** A tab's link, by its `?tab=` value ("mine", "shared", "archived"). */
    tab(tab) {
        return this.tabs.getByRole("link", { name: startsWith(this.t(CASE_TAB_KEYS[tab])) });
    }

    /** Waits for the tab to show `count` cases. */
    async expectTabCount(tab, count) {
        await expect(this.tab(tab)).toHaveAccessibleName(`${this.t(CASE_TAB_KEYS[tab])} ${count}`);
    }

    /** Waits for `tab` to be the tab on screen. */
    async expectCurrentTab(tab) {
        await expect(this.tab(tab)).toHaveAttribute("aria-current", "page");
    }

    async selectTab(tab) {
        await this.tab(tab).click();
        await this.expectCurrentTab(tab);
    }

    // Filters of "My cases"

    get searchBox() {
        return this.page.getByRole("searchbox", { name: this.t("cases_search_label") });
    }

    /** Types a search, as a teacher does, and waits for it in the URL. */
    async search(text) {
        await this.searchBox.fill(text);
        await expect.poll(() => this.query()?.q ?? null).toBe(text.trim() || null);
    }

    get statusChips() {
        return this.page.getByRole("group", { name: this.t("cases_filter_label") });
    }

    /** A status chip, by its `?status=` value ("all" for "All"). */
    statusChip(status) {
        return this.statusChips
            .getByRole("button", { name: startsWith(this.t(CASE_FILTER_KEYS[status])) });
    }

    /** Waits for the chip of `status` to be the active one. */
    async expectActiveChip(status) {
        await expect(this.statusChip(status)).toHaveAttribute("aria-pressed", "true");
    }

    /** The line shown when the search or the filter leaves "My cases" empty. */
    get noMatches() {
        return this.page.getByRole("status").filter({ hasText: this.t("cases_filter_no_matches") });
    }

    get clearFiltersButton() {
        return this.page.getByRole("button", { name: this.t("cases_filter_clear"), exact: true });
    }

    // "Shared by others"

    get sharedSearchBox() {
        return this.page.getByRole("searchbox", { name: this.t("cases_shared_search_label") });
    }

    /** Searches "Shared by others", which keeps no search in the URL. */
    async searchShared(text) {
        await this.sharedSearchBox.fill(text);
    }

    /** The "Import" button of a row of "Shared by others". */
    importButton(title) {
        return this.page.getByRole("button", {
            name: `${this.t("cases_shared_action_import")}: ${title}`, exact: true,
        });
    }

    /** The "View copy" link of a shared case the teacher imported. */
    viewCopyLink(title) {
        return this.page.getByRole("link", {
            name: `${this.t("cases_shared_view_copy")}: ${title}`, exact: true,
        });
    }

    /** The "New design with this case" link of a row of "Shared by others". */
    sharedNewDesignLink(title) {
        return this.page.getByRole("link", {
            name: `${this.t("cases_new_design_action")}: ${title}`, exact: true,
        });
    }

    // Rows

    /** The row of the case titled `title`. */
    row(title) {
        return this.page.getByRole("main").getByRole("row").filter({
            has: this.page.getByRole("link", { name: title, exact: true }),
        });
    }

    /** The row's title link, which opens the case's view. */
    rowLink(title) {
        return this.row(title).getByRole("link", { name: title, exact: true });
    }

    /** The cell of the row under the column header `key`. */
    async cell(title, key) {
        const headers = this.page.getByRole("main").getByRole("columnheader");
        const names = await headers.allInnerTexts();
        const index = names.findIndex(name => name.trim() === this.t(key));
        if (index < 0) {
            throw new Error(`No column "${this.t(key)}" in the table.`);
        }
        return this.row(title).getByRole("cell").nth(index);
    }

    /** The row's one visible action, by its catalog key ("cases_action_edit"). */
    rowAction(title, key) {
        return this.row(title).getByRole("button", { name: this.t(key), exact: true });
    }

    /** The row's sharing switch. */
    shareSwitch(title) {
        return this.page.getByRole("switch", {
            name: `${this.t("cases_share_switch_label")}: ${title}`, exact: true,
        });
    }

    /** The row's "⋯" button. */
    menuButton(title) {
        return this.page.getByRole("button", {
            name: `${this.t("cases_more_actions")}: ${title}`, exact: true,
        });
    }

    /**
     * Opens the row's "⋯" menu and returns its entries: menu items, each
     * named by its label and, when disabled, the reason.
     */
    async openRowMenu(title) {
        await this.menuButton(title).click();
        const entries = this.page.getByRole("menuitem");
        await expect(entries.first()).toBeVisible();
        return entries;
    }

    /** An entry of the open "⋯" menu, by its catalog key. */
    menuEntry(key) {
        return this.page.getByRole("menuitem", { name: startsWith(this.t(key)) });
    }

    /** Opens the row's menu and runs its entry `key`. */
    async runRowMenuAction(title, key) {
        await this.openRowMenu(title);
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

    async expectMenuEntryEnabled(key) {
        await expect(this.menuEntry(key)).not.toHaveAttribute("aria-disabled", "true");
    }

    /** Closes the open menu without choosing an entry. */
    async closeMenu() {
        await this.page.keyboard.press("Escape");
        await expect(this.page.getByRole("menuitem")).toHaveCount(0);
    }

    // Footer

    /** The footer's "n of m cases". */
    showing(shown, total) {
        return this.page.getByRole("main").getByText(this.t("cases_showing", { shown, total }));
    }

    // Notices and dialogs

    /** The notice after a row action or an import, found by its message. */
    notice(message) {
        return this.page.getByRole("status").filter({ hasText: message });
    }

    /** A link of the notice, by its catalog key ("cases_notice_undo"). */
    noticeAction(message, key) {
        return this.notice(message).getByRole("button", { name: this.t(key), exact: true });
    }

    /** A short-lived message of the page, such as the sharing switch's, by its text. */
    message(text) {
        return this.page.getByText(text);
    }

    /** The dialog that asks before deleting the case titled `title`. */
    deleteDialog(title) {
        return this.page.getByRole("dialog", {
            name: this.t("cases_delete_dialog_title", { title }), exact: true,
        });
    }

    /** A button of the delete dialog, by its catalog key. */
    deleteDialogButton(title, key) {
        return this.deleteDialog(title).getByRole("button", { name: this.t(key), exact: true });
    }

    /** The dialog that asks before a case becomes public. */
    get publicationDialog() {
        return this.page.getByRole("dialog", {
            name: this.t("case_publication_notice_title"), exact: true,
        });
    }

    async confirmPublication() {
        await this.publicationDialog.getByRole("button", {
            name: this.t("case_publication_notice_confirm"), exact: true,
        }).click();
        await expect(this.publicationDialog).toBeHidden();
    }

    async cancelPublication() {
        // The dialog's close button and its footer button are both "Cancel".
        await this.publicationDialog
            .getByRole("button", { name: this.t("cancel"), exact: true }).last().click();
        await expect(this.publicationDialog).toBeHidden();
    }

    /** The page's empty line of a tab, by its catalog key. */
    emptyLine(key) {
        return this.page.getByRole("main").getByText(this.t(key));
    }
}

/**
 * Makes the page's lists answer `cases` for each scope given:
 * `{ own, archived, public }`, each a list of cases as GET /cases returns
 * them. Scopes not given are the server's.
 */
export async function showCaseLists(page, lists) {
    await page.route(/\/cases(\?.*)?$/, async route => {
        const request = route.request();
        const url = new URL(request.url());
        const scope = url.searchParams.get("scope") || "own";
        if (request.method() !== "GET" || url.pathname !== "/cases" || !(scope in lists)) {
            await route.fallback();
            return;
        }
        await route.fulfill({ json: { status: "ok", result: lists[scope] } });
    });
}
