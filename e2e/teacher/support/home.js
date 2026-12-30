// The teacher's home as a teacher sees it: the React page `/teacher/`
// (#1584, epic #1503), where sign-in lands, which replaced the AngularJS home
// `/home#!/` (epic #1093). The characterization tests of #1577 were written
// against the AngularJS home; the switch changed `homeUrl` and the cards,
// links where the AngularJS ones were buttons, and the tests kept their
// assertions. `/home#!/` and a bare `/home` now redirect here.
//
// The home has six cards, to create and to find cases, designs and
// activities, then "Actividades en curso" and "Terminadas recientemente" in
// the Activities page's table (support/activities.js, `ActivityRows`), with
// counts and links to that page.
import { expect } from "@playwright/test";
import { escapeRegExp } from "./dashboard.js";
import { reactUrl } from "./app-routes.js";
import { ActivityRows, routeActivities } from "./activities.js";

/** The home's URL. */
export function homeUrl() {
    return reactUrl("/");
}

// The cards, by the catalog key of their caption, with the route each opens.
export const HOME_CARDS = Object.freeze([
    { key: "create_case", route: "/cases/new" },
    { key: "search_cases", route: "/cases" },
    { key: "design_activity", route: "/designs/new" },
    { key: "search_designs", route: "/designs" },
    { key: "launch_activity", route: "/activities/new" },
    { key: "view_activities", route: "/activities" },
]);

// The text of a count link, a number alone. The "Ver las n … →" link below
// a table can have the same accessible name.
const BARE_COUNT = /^\s*\d+\s*$/;

// A whole text built from a catalog string with a "@" placeholder.
function templatePattern(text, placeholder = "\\d+") {
    return new RegExp(`^${escapeRegExp(text).replace("@", placeholder)}$`);
}

export class TeacherHome {
    constructor(page, t) {
        this.page = page;
        this.t = t;
    }

    async open() {
        await this.page.goto(homeUrl());
        await expect(this.heading).toBeVisible();
    }

    get heading() {
        return this.page.getByRole("main")
            .getByRole("heading", { level: 2, name: this.t("teacher_workbench") });
    }

    // Cards

    /** A card, a link, by the catalog key of its caption ("search_designs"). */
    card(key) {
        const text = escapeRegExp(this.t(key));
        // The AngularJS card's image and its caption both said it; the
        // React card's photo has no text of its own.
        return this.page.getByRole("main")
            .getByRole("link", { name: new RegExp(`^${text}( ${text})?$`) });
    }

    // Activities

    /** "Actividades en curso", its heading's region. */
    get ongoingSection() {
        return this.page.getByRole("region", { name: this.t("home_activities_ongoing_title") });
    }

    /** "Terminadas recientemente", shown when the teacher has finished activities. */
    get finishedSection() {
        return this.page.getByRole("region", { name: this.t("home_activities_finished_title") });
    }

    /** The rows and row actions of "Actividades en curso". */
    get ongoing() {
        return new ActivityRows(this.page, this.t, this.ongoingSection);
    }

    get finished() {
        return new ActivityRows(this.page, this.t, this.finishedSection);
    }

    /** The rows of a section's table. */
    bodyRows(section) {
        return section.getByRole("row").filter({ hasNot: this.page.getByRole("columnheader") });
    }

    /** The bare count beside "Actividades en curso", a link to En curso. */
    get ongoingCountLink() {
        const many = templatePattern(this.t("home_activities_ongoing_count_title", { count: "@" }));
        const one = this.t("home_activities_view_ongoing_one", { count: 1 });
        return this.ongoingSection.getByRole("link", { name: many })
            .or(this.ongoingSection.getByRole("link", { name: one, exact: true }))
            .filter({ hasText: BARE_COUNT });
    }

    /** "Sin iniciar n", the link to En curso filtered by not started. */
    get notStartedLink() {
        return this.ongoingSection.getByRole("link", {
            name: new RegExp(`^${escapeRegExp(this.t("activities_filter_not_started"))} \\d+$`),
        });
    }

    /**
     * A section's "Ver las n … →" link below its table, for `count`
     * activities: `base` is "home_activities_view_ongoing" or
     * "home_activities_view_finished".
     */
    viewAllLink(section, base, count) {
        const key = `${base}_${count === 1 ? "one" : "other"}`;
        const name = new RegExp(`^${escapeRegExp(this.t(key, { count }))}`);
        return section.getByRole("link", { name })
            .filter({ hasNotText: BARE_COUNT });
    }

    /** The bare count beside "Terminadas recientemente", a link to Terminadas. */
    finishedCountLink(count) {
        const key = `home_activities_view_finished_${count === 1 ? "one" : "other"}`;
        return this.finishedSection.getByRole("link", { name: this.t(key, { count }), exact: true })
            .filter({ hasText: BARE_COUNT });
    }

    /** The page of a teacher with no activities, as on the Activities page. */
    get emptyPage() {
        return this.page.getByRole("region", { name: this.t("activities_empty_page_title") });
    }

    /** The line of a teacher with activities but none in progress. */
    get noneOngoing() {
        return this.ongoingSection.getByText(this.t("activities_empty_ongoing"), { exact: true });
    }

    /** Makes the home's activities list (GET /activities) answer `activities`. */
    async showActivities(activities) {
        await routeActivities(this.page, activities);
    }
}
