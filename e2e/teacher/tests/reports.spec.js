// Characterization tests of an activity's reports page: the consent, one
// responses download per item type, the chat transcript, "include
// superseded", the downloads themselves, and an activity id the teacher
// cannot read. Written against the AngularJS page
// (`/home#!/activities/:id/reports`, #1375) for epic #1503, so the React
// page of sub-issue 04 (#1580) is checked against them before its route
// switches: only support/reports.js changes then.
import { test, expect } from "../support/fixtures.js";
import * as api from "../support/activity-api.js";
import { TeacherReports } from "../support/reports.js";
import { TeacherDashboard, dashboardPath } from "../support/dashboard.js";
import { expectRoute } from "../support/app-routes.js";

// A justification of at least ten words, as the suite's design asks.
const JUSTIFICATION = "Telling the truth to my friend matters more than any grade he could get.";

// The suite's activity with its three participants: each answered the first
// phase's question, and the first wrote `message` in the team phase's chat.
async function activityWithAnswersAndChat(teacherApi, launchActivity, message) {
    const activity = await launchActivity({ join: true });
    await api.startNextPhase(teacherApi, activity.sessionId, 0);
    for (const [index, student] of activity.students.entries()) {
        const phase = await api.currentPhase(student.api, activity.sessionId);
        await api.submitResponse(student.api, activity.sessionId, {
            itemInstanceId: phase.tasks[0].itemInstanceId,
            value:          index + 1,
            justification:  JUSTIFICATION,
        });
    }
    await api.startNextPhase(teacherApi, activity.sessionId, 1);
    const [writer] = activity.students;
    const { chatRoomId } = await api.currentPhase(writer.api, activity.sessionId);
    await api.sendChatMessage(writer.api, chatRoomId, message);
    return activity;
}

test.describe("activity reports", () => {
    test("the consent offers one responses download per item type and the chat transcript",
        async ({ page, t, teacherApi, launchActivity }) => {
            const message = `A message for the transcript ${Date.now().toString(36)}`;
            const activity = await activityWithAnswersAndChat(teacherApi, launchActivity, message);
            const { sessionId } = activity;

            const reports = new TeacherReports(page, t);
            await reports.open(sessionId);
            await expect(reports.notice).toBeVisible();
            await expect(reports.consent).not.toBeChecked();
            await expect(reports.responsesButtons).toHaveCount(0);
            await expect(reports.chatTranscriptButton).toBeHidden();
            await expect(reports.includeSuperseded).toBeHidden();

            await reports.consent.check();
            // The suite's design has semantic differential questions only.
            await expect(reports.responsesButtons).toHaveCount(1);
            await expect(reports.responsesButton("semantic-differential")).toBeVisible();
            await expect(reports.chatTranscriptButton).toBeVisible();
            await expect(reports.includeSuperseded).not.toBeChecked();

            expect(await reports.downloadUrl(reports.responsesButton("semantic-differential")))
                .toBe(`/activity/${sessionId}/full_report?item_type=semantic-differential`);
            expect(await reports.downloadUrl(reports.chatTranscriptButton))
                .toBe(`/activity/${sessionId}/chat_transcript`);

            // "Include superseded" adds what phase restarts replaced to both.
            await reports.includeSuperseded.check();
            expect(await reports.downloadUrl(reports.responsesButton("semantic-differential")))
                .toBe(`/activity/${sessionId}/full_report?item_type=semantic-differential`
                    + "&include_superseded=true");
            expect(await reports.downloadUrl(reports.chatTranscriptButton))
                .toBe(`/activity/${sessionId}/chat_transcript?include_superseded=true`);
        });

    test("the downloads are CSV files with the answers and the chat", async ({
        page, t, teacherApi, launchActivity,
    }) => {
        const message = `A message for the transcript ${Date.now().toString(36)}`;
        const activity = await activityWithAnswersAndChat(teacherApi, launchActivity, message);

        const reports = new TeacherReports(page, t);
        await reports.open(activity.sessionId);
        await reports.consent.check();

        const responses = await reports.download(reports.responsesButton("semantic-differential"));
        expect(responses.suggestedFilename).toMatch(/\.csv$/);
        expect(responses.content.length).toBeGreaterThan(0);
        const responsesText = responses.content.toString("utf8");
        expect(responsesText).toContain(JUSTIFICATION);
        for (const student of activity.students) {
            expect(responsesText).toContain(student.name);
        }

        const transcript = await reports.download(reports.chatTranscriptButton);
        expect(transcript.suggestedFilename).toMatch(/\.csv$/);
        expect(transcript.content.toString("utf8")).toContain(message);
    });

    test("an activity before its first phase has no responses to download", async ({
        page, t, launchActivity,
    }) => {
        const activity = await launchActivity();

        const reports = new TeacherReports(page, t);
        await reports.open(activity.sessionId);
        await reports.consent.check();
        await expect(reports.noItems).toBeVisible();
        await expect(reports.responsesButtons).toHaveCount(0);
        await expect(reports.chatTranscriptButton).toBeVisible();
    });

    test("an unknown activity, or an id that is not one, says so", async ({ page, t }) => {
        const reports = new TeacherReports(page, t);

        // An id no activity of the teacher's has: the server answers 404.
        await reports.open(2_000_000_000);
        await expect(reports.invalidSession).toBeHidden();
        await reports.consent.check();
        await expect(reports.loadError).toBeVisible();
        await expect(reports.responsesButtons).toHaveCount(0);

        // Not a positive integer: the page says so at once, and offers no
        // download even after the consent.
        await reports.open("not-an-id");
        await expect(reports.invalidSession).toBeVisible();
        await reports.consent.check();
        await expect(reports.chatTranscriptButton).toBeHidden();
        await expect(reports.responsesButtons).toHaveCount(0);
    });

    test("a finished activity's dashboard opens the reports, and Volver returns to it", async ({
        page, t, teacherApi, launchActivity,
    }) => {
        const activity = await launchActivity();
        await api.finishActivity(teacherApi, activity.sessionId);
        const dashboard = new TeacherDashboard(page, t);
        await dashboard.open(activity.sessionId);
        await dashboard.reportsButton.click();

        const reports = new TeacherReports(page, t);
        await expect(reports.heading).toBeVisible();
        await expectRoute(page, `/activities/${activity.sessionId}/reports`);
        await reports.backButton.click();
        await expect.poll(() => new URL(page.url()).pathname)
            .toBe(dashboardPath(activity.sessionId));
    });
});
