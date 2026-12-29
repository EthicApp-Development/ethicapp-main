// The activity dashboard as a teacher sees it: the React page
// `/teacher/activities/:id` (epic #1502, #1535), which replaced the AngularJS
// `/home#!/activities/:id`, now a redirect to it. Found by role and
// accessible name in the project's locale, as the tests were first written
// against the AngularJS page.
import { expect } from "@playwright/test";

/** The React dashboard's path for an activity. */
export function dashboardPath(sessionId) {
    return `/teacher/activities/${sessionId}`;
}

export class TeacherDashboard {
    constructor(page, t) {
        this.page = page;
        this.t = t;
    }

    async open(sessionId) {
        await this.page.goto(dashboardPath(sessionId));
        await expect(this.bar.getByRole("heading", { level: 2 })).toBeVisible();
    }

    get bar() {
        return this.page.getByRole("region", { name: this.t("activity_bar_region_label") });
    }

    get startNextPhaseButton() {
        return this.bar.getByRole("button", { name: this.t("start_next_phase_button") });
    }

    get endActivityButton() {
        return this.bar.getByRole("button", { name: this.t("end_activity_button") });
    }

    get reportsButton() {
        return this.bar.getByRole("button", { name: this.t("activity_reports_button") });
    }

    /** A phase mode, "individual" or "team", as the dashboard names it. */
    modeName(mode) {
        return this.t(mode === "team"
            ? "activity_bar_phase_mode_team"
            : "activity_bar_phase_mode_individual");
    }

    /** The bar's phase chip text, "Phase 1 of 2 · Individual". */
    phaseLabel(number, total, mode) {
        return this.t("activity_bar_phase_label", { number, total, mode: this.modeName(mode) });
    }

    /** The responses toolbar heading, "Phase 1 · Individual". */
    phaseHeading(number, mode) {
        return this.page.getByRole("heading", {
            level: 3,
            name:  this.t("dashboard_phase_name", { number, mode: this.modeName(mode) }),
        });
    }

    /** A phase of the phase navigator, by its number. */
    phaseNavigatorButton(number) {
        return this.page.getByRole("button", {
            name: new RegExp(`^${escapeRegExp(this.t("dashboard_phase_pill", { number }))} · `),
        });
    }

    get hideNamesSwitch() {
        return this.page.getByRole("switch", { name: this.t("dashboard_hide_names") });
    }

    /** Turns "Hide names" on or off by clicking its label, as a teacher does. */
    async setNamesHidden(hidden) {
        const label = this.page.getByText(this.t("dashboard_hide_names"), { exact: true });
        if (await this.hideNamesSwitch.isChecked() !== hidden) {
            await label.click();
        }
        if (hidden) {
            await expect(this.hideNamesSwitch).toBeChecked();
        } else {
            await expect(this.hideNamesSwitch).not.toBeChecked();
        }
    }

    /** The responses table's row with a cell that reads `name` exactly. */
    responseRow(name) {
        return this.page.getByRole("row").filter({
            has: this.page.getByRole("cell", { name, exact: true }),
        }).filter({ hasNot: this.page.getByRole("columnheader") });
    }

    /** A group's summary row, "Group 1". */
    groupRow(number) {
        return this.responseRow(`${this.t("group_label")} ${number}`);
    }

    /** "Member B": a group member's pseudonym while names are hidden. */
    get memberPseudonym() {
        return templatePattern(this.t("dashboard_hidden_name_member", { letter: "@" }), "[A-Z]");
    }

    /** "Participant 42": a participant's pseudonym while names are hidden. */
    get participantPseudonym() {
        const template = this.t("dashboard_hidden_name_participant", { number: "@" });
        return templatePattern(template, "\\d+");
    }

    /** The response detail panel, named by its heading. */
    detailPanel(name) {
        return this.page.getByRole("complementary", { name });
    }

    studentDetailPanel(studentName) {
        return this.detailPanel(`${this.t("answerOf")} ${studentName}`);
    }

    groupDetailPanel(groupNumber, phaseNumber) {
        const phase = this.t("dashboard_phase_pill", { number: phaseNumber });
        return this.detailPanel(`${this.t("group_label")} ${groupNumber} · ${phase}`);
    }

    /**
     * Presses and holds `button` with the mouse until `release()` is called:
     * the hold-to-confirm controls act after 2.5 s held, and releasing
     * earlier cancels.
     */
    async press(button) {
        await button.hover();
        await this.page.mouse.down();
        return async () => {
            await this.page.mouse.up();
        };
    }
}

export function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// A whole-text pattern of `text` with its "@" as `placeholderPattern`.
function templatePattern(text, placeholderPattern) {
    return new RegExp(`^${escapeRegExp(text).replace("@", placeholderPattern)}$`);
}
