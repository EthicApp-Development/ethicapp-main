// The reports page of an activity as a teacher sees it: the AngularJS page
// `/home#!/activities/:id/reports` (#1375). Sub-issue 04 of epic #1503
// (#1580) ports it to React at `/teacher/activities/:id/reports`, with the
// same content: it changes `reportsUrl` and whatever the React page names
// differently, and the tests keep their assertions.
//
// The page only opens server URLs: once the teacher accepts the notice, one
// responses download per item type of the activity and the chat transcript.
// The AngularJS page opens each in a new window; `downloadUrl` and
// `download` follow the request whatever opens it.
import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { angularUrl } from "./app-routes.js";

/** The reports page's URL of activity `sessionId`. */
export function reportsUrl(sessionId) {
    return angularUrl(`/activities/${sessionId}/reports`);
}

// The item types' names on the page, by type; another type gets the generic one.
const ITEM_TYPE_KEYS = Object.freeze({
    "semantic-differential": "activity_reports_item_type_semantic_differential",
    "rankable-list":         "activity_reports_item_type_rankable_list",
});

// The server's report URLs: GET /activity/:id/full_report and
// /activity/:id/chat_transcript.
const REPORT_REQUEST = /\/activity\/[^/]+\/(full_report|chat_transcript)(\?|$)/;

export class TeacherReports {
    constructor(page, t) {
        this.page = page;
        this.t = t;
    }

    /** Opens the reports page of activity `sessionId`, an id or any text. */
    async open(sessionId) {
        await this.page.goto(reportsUrl(sessionId));
        await expect(this.heading).toBeVisible();
    }

    get heading() {
        return this.page.getByRole("main")
            .getByRole("heading", { level: 2, name: this.t("activity_reports_title") });
    }

    get notice() {
        return this.page.getByText(this.t("activity_reports_notice"), { exact: true });
    }

    get consent() {
        return this.page.getByRole("checkbox", { name: this.t("activity_reports_consent_label") });
    }

    get includeSuperseded() {
        return this.page
            .getByRole("checkbox", { name: this.t("activity_reports_include_superseded") });
    }

    /** The responses download of `itemType` ("semantic-differential"). */
    responsesButton(itemType) {
        const typeKey = ITEM_TYPE_KEYS[itemType] ?? "activity_reports_item_type_other";
        return this.page.getByRole("button", {
            name: `${this.t("activity_reports_responses_button")}: ${this.t(typeKey)}`, exact: true,
        });
    }

    /** Every responses download on the page. */
    get responsesButtons() {
        return this.page.getByRole("button", {
            name: new RegExp(`^${this.t("activity_reports_responses_button")}: `),
        });
    }

    get chatTranscriptButton() {
        return this.page.getByRole("button", { name: this.t("chat_log_button"), exact: true });
    }

    get backButton() {
        return this.page.getByRole("button", { name: this.t("go_back"), exact: true });
    }

    /** The message of an activity id that is not a positive integer. */
    get invalidSession() {
        return this.page.getByRole("alert")
            .filter({ hasText: this.t("activity_reports_invalid_session") });
    }

    /** The message when the activity's item types cannot be read. */
    get loadError() {
        return this.page.getByRole("alert")
            .filter({ hasText: this.t("activity_reports_load_error") });
    }

    /** What the page says for an activity without item instances yet. */
    get noItems() {
        return this.page.getByText(this.t("activity_reports_no_items"), { exact: true });
    }

    /**
     * Clicks the download `control` and resolves with the URL of the report
     * it requests, relative to the server: "/activity/42/full_report?...".
     * A window it opens is closed.
     */
    async downloadUrl(control) {
        const context = this.page.context();
        const request = context.waitForEvent("request", req => REPORT_REQUEST.test(req.url()));
        const opened = context.waitForEvent("page", { timeout: 5_000 }).catch(() => null);
        await control.click();
        const url = new URL((await request).url());
        const popup = await opened;
        await popup?.close();
        return `${url.pathname}${url.search}`;
    }

    /**
     * Clicks the download `control` and resolves with the file it downloads:
     * `{ url, suggestedFilename, content }`, its content as a Buffer.
     */
    async download(control) {
        const context = this.page.context();
        const onPage = this.page.waitForEvent("download");
        const inPopup = context.waitForEvent("page").then(popup => popup.waitForEvent("download"));
        await control.click();
        const file = await Promise.race([onPage, inPopup]);
        const path = await file.path();
        const url = new URL(file.url());
        return {
            url:               `${url.pathname}${url.search}`,
            suggestedFilename: file.suggestedFilename(),
            content:           await readFile(path),
        };
    }
}
