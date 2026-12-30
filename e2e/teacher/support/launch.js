// The launch wizard as a teacher sees it: the AngularJS wizard
// `/home#!/activities/new` and `/home#!/activities/new/:designId` (epic
// #965). Sub-issue 05 of epic #1503 (#1581) ports it to React at
// `/teacher/activities/new` and `/teacher/activities/new/:designId`: it
// changes `launchWizardUrl` and whatever the React wizard names differently,
// and the tests keep their assertions.
//
// Step 1 chooses a design from the teacher's launchable designs, with a
// search and a preview; step 2 asks for the description and, as the design
// needs, the AI services switch and the time mode, then launches. Only this
// module knows the wizard's URLs and mechanics.
import { expect } from "@playwright/test";
import { escapeRegExp } from "./dashboard.js";
import { angularUrl, currentRoute, startsWith } from "./app-routes.js";

/** The wizard's URL, for design `designId` when given. */
export function launchWizardUrl(designId = null) {
    return angularUrl(designId === null ? "/activities/new" : `/activities/new/${designId}`);
}

// The time modes, by the value POST /activities sends, with their labels.
export const TIME_MODE_KEYS = Object.freeze({
    soft: "launch_wizard_time_soft",
    hard: "launch_wizard_time_hard",
    none: "launch_wizard_time_none",
});

/**
 * The requests of a launch, POST /sessions then POST /activities: the stage
 * a test makes fail with `failLaunchAt`.
 */
const LAUNCH_STAGE_PATHS = Object.freeze({
    session:  "/sessions",
    activity: "/activities",
});

export class TeacherLaunchWizard {
    constructor(page, t) {
        this.page = page;
        this.t = t;
    }

    // Navigation

    /** Opens the wizard, on step 1, or for design `designId` on step 2. */
    async open(designId = null) {
        await this.page.goto(launchWizardUrl(designId));
        await expect(this.heading).toBeVisible();
    }

    /** Opens step 1 and waits for the teacher's designs. */
    async openChooseStep() {
        await this.open();
        await expect(this.designList).toBeVisible();
    }

    get heading() {
        return this.page.getByRole("main")
            .getByRole("heading", { level: 2, name: this.t("launch_activity_title") });
    }

    /** The route the browser is on: `{ path }` below /teacher/ or after "#!". */
    route() {
        return currentRoute(this.page).path;
    }

    /** Waits for the wizard of design `designId`, or for step 1 without one. */
    async expectWizardFor(designId = null) {
        const path = designId === null ? "/activities/new" : `/activities/new/${designId}`;
        await expect.poll(() => this.route()).toBe(path);
    }

    // Step 1

    get searchBox() {
        return this.page.getByRole("searchbox", { name: this.t("search_designs") });
    }

    /** Types a search and waits for the list to follow it. */
    async search(text) {
        await this.searchBox.fill(text);
    }

    get designList() {
        return this.page.getByRole("radiogroup", { name: this.t("launch_wizard_designs_label") });
    }

    /** The radio of the design titled `title`. */
    designOption(title) {
        return this.designList.getByRole("radio", { name: new RegExp(escapeRegExp(title)) });
    }

    /** "n diseños", the count of designs the search leaves. */
    listCount(count) {
        const key = count === 1 ? "launch_wizard_order_one" : "launch_wizard_order_other";
        return this.page.getByRole("status").filter({ hasText: this.t(key, { count }) });
    }

    /** The line that says the search leaves no design. */
    get noDesignsFound() {
        return this.page.getByText(this.t("empty_launch_designs_search_message"), { exact: true });
    }

    /** "n diseños con errores · Revisar en Diseños", for `count` designs. */
    errorsLine(count) {
        const key = count === 1 ? "launch_wizard_errors_one" : "launch_wizard_errors_other";
        return this.page.getByText(this.t(key, { count }));
    }

    /** The errors line's link to the designs library, filtered by errors. */
    get reviewErrorsLink() {
        return this.page.getByRole("link", { name: this.t("launch_wizard_review_in_designs") });
    }

    /** The preview of the design chosen in step 1. */
    get preview() {
        return this.page.getByRole("complementary", { name: this.t("launch_wizard_preview") });
    }

    /** The preview's title. */
    get previewTitle() {
        return this.preview.getByRole("heading", { level: 3 });
    }

    /** The preview's phases, in order. */
    get previewPhases() {
        return this.preview.getByRole("list", { name: this.t("launch_wizard_phases_label") })
            .getByRole("listitem");
    }

    /** The preview's "Ver diseño" link, which opens the design in a new tab. */
    get viewDesignLink() {
        return this.preview
            .getByRole("link", { name: startsWith(this.t("launch_wizard_view_design")) });
    }

    /** What step 1 says before a design is chosen. */
    get previewEmpty() {
        return this.page.getByText(this.t("launch_wizard_preview_empty"), { exact: true });
    }

    /** The error of a route whose design cannot be launched. */
    get routeDesignError() {
        return this.page.getByRole("alert")
            .filter({ hasText: this.t("launch_wizard_error_route_design") });
    }

    get nextButton() {
        return this.page.getByRole("button", { name: this.t("launch_wizard_next") });
    }

    /** Chooses the design titled `title` and goes on to step 2. */
    async chooseDesign(title) {
        await this.search(title);
        await this.designOption(title).check();
        await this.nextButton.click();
        await expect(this.descriptionField).toBeVisible();
    }

    // Step 2

    get descriptionField() {
        return this.page
            .getByRole("textbox", { name: this.t("launch_activity_description_label") });
    }

    /** The design step 2 launches, as its card names it. */
    chosenDesign(title) {
        return this.page.getByText(title, { exact: true }).first();
    }

    get changeDesignButton() {
        return this.page.getByRole("button", { name: this.t("launch_wizard_change_design") });
    }

    /** The teacher's earlier descriptions, "Usadas antes", in order. */
    get previousDescriptions() {
        return this.page.getByRole("list", { name: this.t("launch_wizard_used_before") })
            .getByRole("button");
    }

    previousDescription(text) {
        return this.previousDescriptions.filter({ hasText: text });
    }

    /** The time mode card, shown for a design with phase durations. */
    get timeModeGroup() {
        return this.page.getByRole("group", { name: this.t("launch_wizard_time_title") });
    }

    /** A time mode's radio, by its value ("soft", "hard", "none"). */
    timeModeOption(mode) {
        return this.timeModeGroup
            .getByRole("radio", { name: startsWith(this.t(TIME_MODE_KEYS[mode])) });
    }

    /** The AI services switch, shown for a design whose services can run. */
    get aiServicesSwitch() {
        return this.page.getByRole("switch", { name: this.t("launch_wizard_ai_switch") });
    }

    /** The AI services card, named by the switch's label or its title. */
    get aiServicesCard() {
        return this.page.getByRole("region", { name: this.t("launch_wizard_ai_switch") })
            .or(this.page.getByRole("region", { name: this.t("launch_wizard_ai_title") }));
    }

    get launchButton() {
        return this.page.getByRole("button", { name: this.t("launch_wizard_launch"), exact: true });
    }

    /** The action bar's error after a failed launch, `key` of the catalog. */
    launchError(key) {
        return this.page.getByRole("alert").filter({ hasText: this.t(key) });
    }

    /** Fills the description and launches. */
    async launch(description) {
        await this.descriptionField.fill(description);
        await this.launchButton.click();
    }

    /**
     * Makes the launch's request at `stage` ("session", POST /sessions, or
     * "activity", POST /activities) answer `status` with `body`, once.
     */
    async failLaunchAt(stage, status, body = { status: "err" }) {
        const path = LAUNCH_STAGE_PATHS[stage];
        let answered = false;
        await this.page.route(url => new URL(url).pathname === path, async (route) => {
            if (answered || route.request().method() !== "POST") {
                await route.fallback();
                return;
            }
            answered = true;
            await route.fulfill({ status, json: body });
        });
    }
}
