// Characterization tests of the activity dashboard: what a teacher sees and
// does while an activity runs. Written against the AngularJS dashboard
// (`/home#!/activities/:id`, epic #1501), they now run against the React page
// that replaced it (`/teacher/activities/:id`, epic #1502, #1535).
import { test, expect } from "../support/fixtures.js";
import * as api from "../support/activity-api.js";
import { TeacherDashboard, dashboardPath, escapeRegExp } from "../support/dashboard.js";

const HOLD_MS = 2500;

// A justification of at least ten words, as the suite's design asks.
const JUSTIFICATION = "Telling the truth to my friend matters more than any grade he could get.";

async function answerFirstItem(student, sessionId, value, justification = JUSTIFICATION) {
    const phase = await api.currentPhase(student.api, sessionId);
    await api.submitResponse(student.api, sessionId, {
        itemInstanceId: phase.tasks[0].itemInstanceId,
        value,
        justification,
    });
}

test.describe("activity dashboard", () => {
    test("launching an activity from the launch wizard opens its dashboard", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const stamp = `${testInfo.project.name} ${Date.now().toString(36)}`;
        const title = `E2E launch wizard ${stamp}`;
        const description = `Launched from the wizard ${stamp}`;
        await api.createDesign(teacherApi, api.twoPhaseDesign(title));

        // Step 1: find the design and choose it.
        await page.goto("/home#!/activities/new");
        await page.getByRole("searchbox", { name: t("search_designs") }).fill(title);
        await page.getByRole("radio", { name: title }).check();
        await page.getByRole("button", { name: t("launch_wizard_next") }).click();

        // Step 2: describe the activity and launch it.
        await page.getByRole("textbox", { name: t("launch_activity_description_label") })
            .fill(description);
        await page.getByRole("button", { name: t("launch_wizard_launch"), exact: true }).click();

        await expect(page).toHaveURL(/\/teacher\/activities\/\d+$/);
        const sessionId = Number(new URL(page.url()).pathname.match(/(\d+)$/)[1]);
        const { descriptor } = await api.activityDescriptor(teacherApi, sessionId);

        const dashboard = new TeacherDashboard(page, t);
        const heading = dashboard.bar.getByRole("heading", { level: 2 });
        await expect(heading).toContainText(title);
        await expect(heading).toContainText(description);
        await expect(dashboard.bar).toContainText(t("initiated"));
        await expect(dashboard.bar).toContainText(t("activity_bar_no_phase"));
        await expect(dashboard.bar)
            .toContainText(`${t("activity_bar_access_code")} ${descriptor.code}`);
        await expect(dashboard.bar)
            .toContainText(t("activity_bar_connected_description", { count: 0 }));
        await expect(dashboard.startNextPhaseButton).toBeVisible();
        await expect(dashboard.endActivityButton).toBeVisible();
        // Before the first phase, the responses tab explains how to start.
        await expect(page.getByRole("tabpanel").getByRole("alert"))
            .toContainText(t("start_activity_instructions_text"));
    });

    test("the AngularJS dashboard's URL opens the React dashboard", async ({
        page, t, launchActivity,
    }) => {
        const activity = await launchActivity();

        // Bookmarks and links of the AngularJS dashboard keep working. The
        // redirect replaces the history entry, so "Back" returns to the page
        // before it: the Activities page, itself redirected to React (#1579).
        await page.goto("/home#!/activities");
        await expect(page.getByRole("main")
            .getByRole("heading", { level: 2, name: t("activities_page_title") })).toBeVisible();
        await page.goto(`/home#!/activities/${activity.sessionId}`);
        const reactUrl = new RegExp(`${escapeRegExp(dashboardPath(activity.sessionId))}$`);
        await expect(page).toHaveURL(reactUrl);
        const dashboard = new TeacherDashboard(page, t);
        await expect(dashboard.bar.getByRole("heading", { level: 2 })).toBeVisible();

        await page.goBack();
        await expect(page).toHaveURL(/\/teacher\/activities$/);
    });

    test("the activity bar's controls act only once held for 2.5 s", async ({
        page, t, launchActivity,
    }) => {
        // A fake clock, so that "held 2.4 s" and "held 2.5 s" are exact.
        await page.clock.install();
        const activity = await launchActivity({ join: true });
        const dashboard = new TeacherDashboard(page, t);
        await dashboard.open(activity.sessionId);

        await expect(dashboard.bar)
            .toContainText(t("activity_bar_connected_description", { count: 3 }));
        // The hold is explained on hover and focus, and is each control's
        // accessible description.
        await expect(dashboard.startNextPhaseButton)
            .toHaveAccessibleDescription(t("activity_hold_next_phase_tip"));
        await expect(dashboard.endActivityButton)
            .toHaveAccessibleDescription(t("activity_hold_end_activity_tip"));

        const phaseStarts = [];
        page.on("request", request => {
            const { pathname } = new URL(request.url());
            if (request.method() === "POST" && pathname.endsWith("/phases/next")) {
                phaseStarts.push(request);
            }
        });

        await page.clock.pauseAt(Date.now() + 1000);

        // Released before 2.5 s: nothing happens, not even later.
        let release = await dashboard.press(dashboard.startNextPhaseButton);
        await page.clock.runFor(HOLD_MS - 100);
        await release();
        await page.clock.runFor(2 * HOLD_MS);
        expect(phaseStarts).toHaveLength(0);
        await expect(dashboard.bar).toContainText(t("activity_bar_no_phase"));

        // Held 2.5 s: the first phase starts, once.
        release = await dashboard.press(dashboard.startNextPhaseButton);
        await page.clock.runFor(HOLD_MS);
        await page.clock.resume();
        await expect(dashboard.bar).toContainText(dashboard.phaseLabel(1, 2, "individual"));
        await release();
        expect(phaseStarts).toHaveLength(1);
        await expect(dashboard.bar).toContainText(t("in_progress"));
    });

    test("starting the next phase moves the bar, the phase navigator and the responses", async ({
        page, t, teacherApi, launchActivity,
    }) => {
        const activity = await launchActivity({ join: true });
        await api.startNextPhase(teacherApi, activity.sessionId, 0);
        const dashboard = new TeacherDashboard(page, t);
        await dashboard.open(activity.sessionId);
        const currentPhase = new RegExp(escapeRegExp(t("dashboard_phase_current")));

        await expect(dashboard.bar).toContainText(dashboard.phaseLabel(1, 2, "individual"));
        await expect(dashboard.phaseHeading(1, "individual")).toBeVisible();
        await expect(dashboard.phaseNavigatorButton(1)).toHaveAccessibleName(currentPhase);
        await expect(dashboard.phaseNavigatorButton(2)).toBeDisabled();

        // A real 2.5 s hold.
        const release = await dashboard.press(dashboard.startNextPhaseButton);
        await expect(dashboard.bar).toContainText(dashboard.phaseLabel(2, 2, "team"));
        await release();

        // The new phase is selected, and it is the last one: no next phase.
        await expect(dashboard.phaseHeading(2, "team")).toBeVisible();
        await expect(dashboard.phaseNavigatorButton(2)).toHaveAccessibleName(currentPhase);
        await expect(dashboard.phaseNavigatorButton(1)).not.toHaveAccessibleName(currentPhase);
        await expect(dashboard.startNextPhaseButton).toHaveCount(0);
        await expect(dashboard.endActivityButton).toBeVisible();

        // An earlier phase stays selectable.
        await dashboard.phaseNavigatorButton(1).click();
        await expect(dashboard.phaseHeading(1, "individual")).toBeVisible();
    });

    test("a participant's response reaches the table without a reload", async ({
        page, t, teacherApi, launchActivity,
    }) => {
        const activity = await launchActivity({ join: true });
        await api.startNextPhase(teacherApi, activity.sessionId, 0);
        const dashboard = new TeacherDashboard(page, t);
        await dashboard.open(activity.sessionId);
        const [student] = activity.students;
        const responses = page.getByRole("tabpanel");
        const answered = count => responses.getByText(
            t("dashboard_answered_count", { answered: count, participants: 3 }));

        const row = dashboard.responseRow(student.name);
        await expect(row.getByRole("cell").nth(1)).toHaveText(t("no_response"));
        await expect(answered(0)).toBeVisible();
        // Gone if the page reloads.
        await page.evaluate(() => {
            window.e2eSamePage = true;
        });

        await answerFirstItem(student, activity.sessionId, 4);

        await expect(row.getByRole("cell").nth(1)).toHaveText("4");
        await expect(answered(1)).toBeVisible();
        expect(await page.evaluate(() => window.e2eSamePage)).toBe(true);
    });

    test("a response row opens the response detail panel", async ({
        page, t, teacherApi, launchActivity,
    }) => {
        const activity = await launchActivity({ join: true });
        await api.startNextPhase(teacherApi, activity.sessionId, 0);
        const [student, other] = activity.students;
        await answerFirstItem(student, activity.sessionId, 2);

        const dashboard = new TeacherDashboard(page, t);
        await dashboard.open(activity.sessionId);
        const row = dashboard.responseRow(student.name);
        await row.click();

        // Next to the table, which stays visible, with the row marked.
        const panel = dashboard.studentDetailPanel(student.name);
        await expect(panel).toBeVisible();
        await expect(row).toBeVisible();
        await expect(row).toHaveAttribute("aria-current", "true");
        await expect(panel).toContainText(t("dashboard_phase_name", {
            number: 1,
            mode:   dashboard.modeName("individual"),
        }));
        await expect(panel.getByRole("radio", { name: "2", exact: true })).toBeChecked();
        await expect(panel).toContainText(JUSTIFICATION);

        // Another row replaces the panel's content.
        await dashboard.responseRow(other.name).click();
        await expect(dashboard.studentDetailPanel(other.name)).toBeVisible();
        await expect(panel).toHaveCount(0);

        // Escape closes it, and so does ×.
        await page.keyboard.press("Escape");
        await expect(dashboard.studentDetailPanel(other.name)).toHaveCount(0);
        await row.click();
        await panel.getByRole("button", { name: t("response_detail_close") }).click();
        await expect(panel).toHaveCount(0);
    });

    test("\"Hide names\" shows pseudonyms instead of the participants' names", async ({
        page, t, teacherApi, launchActivity,
    }) => {
        const activity = await launchActivity({ join: true });
        await api.startNextPhase(teacherApi, activity.sessionId, 0);
        await api.startNextPhase(teacherApi, activity.sessionId, 1);
        const [writer] = activity.students;
        const { chatRoomId } = await api.currentPhase(writer.api, activity.sessionId);
        const message = `A message for the projected screen ${Date.now().toString(36)}`;
        await api.sendChatMessage(writer.api, chatRoomId, message);

        const dashboard = new TeacherDashboard(page, t);
        await dashboard.open(activity.sessionId);
        const table = page.getByRole("tabpanel").getByRole("table");
        const names = activity.students.map(student => student.name);

        // Off on every load.
        await expect(dashboard.hideNamesSwitch).not.toBeChecked();
        for (const name of names) {
            await expect(dashboard.responseRow(name)).toBeVisible();
        }

        // A group phase: each member's letter within the group, and the
        // group keeps its name.
        await dashboard.setNamesHidden(true);
        for (const name of names) {
            await expect(table).not.toContainText(name);
        }
        for (const letter of ["A", "B", "C"]) {
            const pseudonym = t("dashboard_hidden_name_member", { letter });
            await expect(dashboard.responseRow(pseudonym)).toBeVisible();
        }
        await expect(dashboard.groupRow(1)).toBeVisible();
        await expect(page.getByRole("searchbox", {
            name: t("dashboard_participant_search_label_hidden"),
        })).toBeVisible();

        // The group's chat names its authors by letter too.
        await dashboard.groupRow(1).click();
        const panel = dashboard.groupDetailPanel(1, 2);
        await expect(panel).toContainText(message);
        await expect(panel).not.toContainText(writer.name);
        await expect(panel.getByText(dashboard.memberPseudonym).first()).toBeVisible();

        // A phase without groups: a number per participant.
        await panel.getByRole("button", { name: t("response_detail_close") }).click();
        await dashboard.phaseNavigatorButton(1).click();
        await expect(dashboard.phaseHeading(1, "individual")).toBeVisible();
        await expect(table.getByRole("cell", { name: dashboard.participantPseudonym }))
            .toHaveCount(3);
        for (const name of names) {
            await expect(table).not.toContainText(name);
        }

        // Off again: the names come back.
        await dashboard.setNamesHidden(false);
        for (const name of names) {
            await expect(dashboard.responseRow(name)).toBeVisible();
        }
    });

    test("the teacher reads and writes in a group's chat", async ({
        page, t, teacherApi, launchActivity,
    }) => {
        const activity = await launchActivity({ join: true });
        await api.startNextPhase(teacherApi, activity.sessionId, 0);
        await api.startNextPhase(teacherApi, activity.sessionId, 1);
        const [first, second, third] = activity.students;
        const { chatRoomId } = await api.currentPhase(first.api, activity.sessionId);
        const stamp = Date.now().toString(36);
        const earlier = `Written before the teacher looked ${stamp}`;
        await api.sendChatMessage(first.api, chatRoomId, earlier);

        const dashboard = new TeacherDashboard(page, t);
        await dashboard.open(activity.sessionId);
        await dashboard.groupRow(1).click();
        const panel = dashboard.groupDetailPanel(1, 2);
        await expect(panel).toContainText(t("response_detail_chat_live"));
        await expect(panel).toContainText(earlier);
        await expect(panel).toContainText(first.name);

        // A message sent while the panel is open arrives in it.
        const live = `Written while the teacher looks ${stamp}`;
        await api.sendChatMessage(second.api, chatRoomId, live);
        await expect(panel).toContainText(live);

        // The teacher writes to the group.
        const fromTeacher = `The teacher joins the discussion ${stamp}`;
        const composer = panel.getByRole("textbox", { name: t("teacher_group_chat_placeholder") });
        await composer.fill(fromTeacher);
        await panel.getByRole("button", { name: t("send"), exact: true }).click();
        await expect(panel).toContainText(fromTeacher);
        await expect(composer).toHaveValue("");

        // And the group's participants read it.
        await expect.poll(async () => {
            const { chat_messages: messages } = await api.chatMessages(third.api, chatRoomId);
            return messages.map(item => item.content);
        }).toContain(fromTeacher);
    });

    test("ending the activity, held for 2.5 s, leaves the reports", async ({
        page, t, teacherApi, launchActivity,
    }) => {
        const activity = await launchActivity({ join: true });
        await api.startNextPhase(teacherApi, activity.sessionId, 0);
        const dashboard = new TeacherDashboard(page, t);
        await dashboard.open(activity.sessionId);
        await expect(dashboard.bar).toContainText(t("in_progress"));

        // A real 2.5 s hold.
        const release = await dashboard.press(dashboard.endActivityButton);
        await expect(dashboard.bar).toContainText(t("finished"));
        await release();

        await expect(dashboard.reportsButton).toBeVisible();
        await expect(dashboard.startNextPhaseButton).toHaveCount(0);
        await expect(dashboard.endActivityButton).toHaveCount(0);
        await expect.poll(async () => {
            const { descriptor } = await api.activityDescriptor(teacherApi, activity.sessionId);
            return descriptor.status;
        }).toBe("finished");
    });
});
