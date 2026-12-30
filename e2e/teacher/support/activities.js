// The Activities page as a teacher sees it: the React page
// `/teacher/activities` (#1579, epic #1503), which replaced the AngularJS
// page `/home#!/activities` (epic #1046), keeping the tabs and filters in
// the query. The characterization tests of #1577 were written against the
// AngularJS page; the switch changed `activitiesUrl` only, and the tests kept
// their assertions. `/home#!/activities` now redirects here.
//
// Only this module knows the page's URL and mechanics. Controls are found by
// role and by the translated text of the catalogs. A row is found by a text
// of its title link, usually the activity's description, unique to the test.
//
// The activities table and its notices are shared with the home
// (support/home.js), so `ActivityRows` is exported for it.
import { expect } from "@playwright/test";
import { escapeRegExp } from "./dashboard.js";
import { currentRoute, queryOf, reactUrl, startsWith } from "./app-routes.js";

// The page's route and the keys of its state in the query.
const ACTIVITIES_ROUTE = "/activities";
const QUERY_KEYS = ["tab", "status", "q"];

/** The Activities page's URL with `query`: `{ tab, status, q }`. */
export function activitiesUrl(query = {}) {
    return reactUrl(ACTIVITIES_ROUTE, query);
}

// The catalog keys of the tabs, by their `?tab=` value ("ongoing" has none).
export const ACTIVITY_TAB_KEYS = Object.freeze({
    ongoing:  "activities_tab_ongoing",
    finished: "activities_tab_finished",
    archived: "activities_tab_archived",
});

// The catalog keys of the status chips of "En curso", by their `?status=`
// value ("all" has none).
export const ACTIVITY_FILTER_KEYS = Object.freeze({
    "all":         "activities_filter_all",
    "not-started": "activities_filter_not_started",
    "in-progress": "activities_filter_in_progress",
});

/**
 * The rows of an activities table and the notices of their actions, in
 * `scope` (the page, or a section of the home).
 */
export class ActivityRows {
    constructor(page, t, scope = page) {
        this.page = page;
        this.t = t;
        this.scope = scope;
    }

    /** The row whose title link contains `text`. */
    row(text) {
        return this.scope.getByRole("row").filter({
            has: this.page.getByRole("link", { name: new RegExp(escapeRegExp(text)) }),
        });
    }

    /** The row's title link, which opens the activity's dashboard. */
    rowLink(text) {
        return this.row(text).getByRole("link", { name: new RegExp(escapeRegExp(text)) });
    }

    /** The cell of the row under the column header `key`. */
    async cell(text, key) {
        const headers = this.scope.getByRole("columnheader");
        const names = await headers.allInnerTexts();
        const index = names.findIndex(name => name.trim() === this.t(key));
        if (index < 0) {
            throw new Error(`No column "${this.t(key)}" in the table.`);
        }
        return this.row(text).getByRole("cell").nth(index);
    }

    /** The row's one visible action, by its catalog key ("activities_action_reports"). */
    rowAction(text, key) {
        return this.row(text).getByRole("button", { name: this.t(key), exact: true });
    }

    /** The row's "⋯" button. */
    menuButton(text) {
        return this.row(text).getByRole("button", {
            name: startsWith(`${this.t("activities_more_actions")}: `),
        });
    }

    /**
     * Opens the row's "⋯" menu and returns its entries: menu items, each
     * named by its label and, when disabled, the reason.
     */
    async openRowMenu(text) {
        await this.menuButton(text).click();
        const entries = this.page.getByRole("menuitem");
        await expect(entries.first()).toBeVisible();
        return entries;
    }

    /** An entry of the open "⋯" menu, by its catalog key. */
    menuEntry(key) {
        return this.page.getByRole("menuitem", { name: startsWith(this.t(key)) });
    }

    /** Opens the row's menu and runs its entry `key`. */
    async runRowMenuAction(text, key) {
        await this.openRowMenu(text);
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

    /** Waits for the menu entry `key` to be disabled, saying `reasonKey`. */
    async expectMenuEntryDisabled(key, reasonKey) {
        const entry = this.menuEntry(key);
        await expect(entry).toBeDisabled();
        await expect(entry).toContainText(this.t(reasonKey));
    }

    async expectMenuEntryEnabled(key) {
        await expect(this.menuEntry(key)).toBeEnabled();
    }

    /** Closes the open menu without choosing an entry. */
    async closeMenu() {
        await this.page.keyboard.press("Escape");
        await expect(this.page.getByRole("menuitem")).toHaveCount(0);
    }

    /** The code's own copy button in the row of activity `code`. */
    copyCodeButton(code) {
        return this.scope.getByRole("button", {
            name: `${this.t("activities_action_copy_code")}: ${code}`, exact: true,
        });
    }

    /** The notice after an action, found by its message. */
    notice(message) {
        return this.page.getByRole("status").filter({ hasText: message });
    }

    /** A link of the notice, by its catalog key ("activities_notice_undo"). */
    noticeAction(message, key) {
        return this.notice(message).getByRole("button", { name: this.t(key), exact: true });
    }

    /** "Se archivó «title»": the notice of an archived activity. */
    archivedMessage(titleText) {
        return this.t("activities_notice_archived", { title: titleText });
    }

    restoredMessage(titleText) {
        return this.t("activities_notice_restored", { title: titleText });
    }
}

export class TeacherActivities extends ActivityRows {
    constructor(page, t) {
        super(page, t, page.getByRole("main"));
    }

    // Navigation

    /** Opens the page with `query`: `{ tab, status, q }`, as the URL keeps them. */
    async open(query = {}) {
        await this.page.goto(activitiesUrl(query));
        await this.expectLoaded();
        await this.expectQuery(query);
    }

    /** Waits for the page's heading and its activities. */
    async expectLoaded() {
        await expect(this.heading).toBeVisible();
        // The tabs show their counts once the activities have loaded.
        await expect(this.tab("ongoing")).toHaveAccessibleName(/\d+$/);
    }

    get heading() {
        return this.page.getByRole("main")
            .getByRole("heading", { level: 2, name: this.t("activities_page_title") });
    }

    /** Whether the browser is on the Activities page. */
    isOpen() {
        return currentRoute(this.page).path === ACTIVITIES_ROUTE;
    }

    /** The page's state in the URL, `{ tab, status, q }`, null when absent. */
    query() {
        const { path, params } = currentRoute(this.page);
        return path === ACTIVITIES_ROUTE ? queryOf(params, QUERY_KEYS) : null;
    }

    /** Waits for the URL to be the page with exactly this state. */
    async expectQuery({ tab = null, status = null, q = null } = {}) {
        await expect.poll(() => this.query()).toEqual({ tab, status, q });
    }

    // Head

    get launchLink() {
        return this.page.getByRole("main")
            .getByRole("link", { name: this.t("activities_launch"), exact: true });
    }

    get designsLink() {
        return this.page.getByRole("main")
            .getByRole("link", { name: startsWith(this.t("activities_page_design_link")) });
    }

    // Tabs

    get tabs() {
        return this.page.getByRole("navigation", { name: this.t("activities_tabs_label") });
    }

    /** A tab's link, by its `?tab=` value ("ongoing", "finished", "archived"). */
    tab(tab) {
        return this.tabs.getByRole("link", { name: startsWith(this.t(ACTIVITY_TAB_KEYS[tab])) });
    }

    /** Waits for the tab to show `count` activities. */
    async expectTabCount(tab, count) {
        await expect(this.tab(tab))
            .toHaveAccessibleName(`${this.t(ACTIVITY_TAB_KEYS[tab])} ${count}`);
    }

    /** Waits for `tab` to be the tab on screen. */
    async expectCurrentTab(tab) {
        await expect(this.tab(tab)).toHaveAttribute("aria-current", "page");
    }

    async selectTab(tab) {
        await this.tab(tab).click();
        await this.expectCurrentTab(tab);
    }

    // Filters

    get searchBox() {
        return this.page.getByRole("searchbox", { name: this.t("activities_search_label") });
    }

    /** Types a search, as a teacher does, and waits for it in the URL. */
    async search(text) {
        await this.searchBox.fill(text);
        await expect.poll(() => this.query()?.q ?? null).toBe(text.trim() || null);
    }

    get statusChips() {
        return this.page.getByRole("group", { name: this.t("activities_filter_label") });
    }

    /** A status chip of "En curso", by its `?status=` value ("all" for "Todas"). */
    statusChip(status) {
        return this.statusChips
            .getByRole("button", { name: startsWith(this.t(ACTIVITY_FILTER_KEYS[status])) });
    }

    /** The line shown when the search or the filter leaves the tab empty. */
    noMatches(messageKey) {
        return this.page.getByRole("status").filter({ hasText: this.t(messageKey) });
    }

    /** That line's button, "Quitar filtros" or "Quitar búsqueda". */
    clearFiltersButton(clearKey) {
        return this.page.getByRole("button", { name: this.t(clearKey), exact: true });
    }

    // Footer

    get showMoreButton() {
        return this.page.getByRole("button", { name: this.t("activities_show_more"), exact: true });
    }

    /** The footer's "Mostrando n de m", or its "sin iniciar" form with `key`. */
    showing(shown, total, key = "activities_showing") {
        return this.page.getByRole("main").getByText(this.t(key, { shown, total }));
    }

    /** The rows of the table on screen. */
    get bodyRows() {
        return this.page.getByRole("main").getByRole("row")
            .filter({ hasNot: this.page.getByRole("columnheader") });
    }

    // Empty page

    /** The page of a teacher with no activities, named by its heading. */
    get emptyPage() {
        return this.page.getByRole("region", { name: this.t("activities_empty_page_title") });
    }

    /** Its steps, in order. */
    get emptyPageSteps() {
        return this.emptyPage
            .getByRole("list", { name: this.t("activities_empty_page_steps_label") })
            .getByRole("listitem");
    }

    /**
     * Makes GET /activities answer `activities` instead of the teacher's,
     * and, with `designs`, GET /designs answer them: the empty page reads the
     * teacher's designs to decide whether to show "Prepara un diseño".
     */
    async showActivities(activities, { designs } = {}) {
        await routeActivities(this.page, activities);
        if (designs !== undefined) {
            await this.page.route(/\/designs(\?.*)?$/, async (route) => {
                const request = route.request();
                if (request.method() !== "GET" || new URL(request.url()).pathname !== "/designs") {
                    await route.fallback();
                    return;
                }
                await route.fulfill({ json: { status: "ok", result: designs } });
            });
        }
    }
}

/**
 * Makes the page's activities list (GET /activities) answer `activities`,
 * or, given a function, the server's list as that function changes it.
 */
export async function routeActivities(page, activities) {
    await page.route(/\/activities(\?.*)?$/, async (route) => {
        const request = route.request();
        if (request.method() !== "GET" || new URL(request.url()).pathname !== "/activities") {
            await route.fallback();
            return;
        }
        if (typeof activities === "function") {
            let response;
            let body;
            try {
                response = await route.fetch();
                body = await response.json();
            } catch {
                // The test ended, or the page left, while the list loaded.
                return;
            }
            body.activities = activities(body.activities);
            await route.fulfill({ response, json: body });
            return;
        }
        await route.fulfill({ json: { status: "ok", activities } });
    });
}
