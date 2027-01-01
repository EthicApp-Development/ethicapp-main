// Characterization tests of the Activities page: its tabs, filters and
// search in the URL, "Mostrar más", each row's action and "⋯" menu, archive
// and restore with their notices, copying the code, and the empty page.
// Written against the AngularJS page (`/home#!/activities`, epic #1046) for
// epic #1503; the React page of sub-issue 03 (#1579) passes them with only
// support/activities.js changed. The old hash URL redirects to it.
//
// Each test makes its own activities through the API, with a description
// unique to the run, the project and the test, and finds its rows by it.
import { test, expect } from "../support/fixtures.js";
import * as api from "../support/activity-api.js";
import * as designApi from "../support/design-api.js";
import { makeActivity, uniqueTitle } from "../support/activity-data.js";
import { TeacherActivities } from "../support/activities.js";
import { currentRoute, expectRoute, legacyHomeUrl } from "../support/app-routes.js";
import { dashboardPath } from "../support/dashboard.js";

// The tab each listed activity belongs to, by the API's account: archived
// whatever its status, else finished (status 3), else ongoing.
function tabOf(activity) {
    if (activity.archived === true) {
        return "archived";
    }
    return Number(activity.status) === 3 ? "finished" : "ongoing";
}

async function tabCounts(teacherApi) {
    const counts = { ongoing: 0, finished: 0, archived: 0 };
    for (const activity of await api.listActivities(teacherApi)) {
        counts[tabOf(activity)] += 1;
    }
    return counts;
}

// The activities of a test: one per state, named after the test, with the
// test's stamp in each description.
async function makeActivities(teacherApi, testInfo, label, states) {
    const stamp = uniqueTitle(testInfo, label);
    const activities = {};
    for (const state of states) {
        activities[state] = await makeActivity(teacherApi, {
            name: `${stamp} ${state}`, description: `${stamp} ${state} description`, state,
        });
    }
    return { stamp, ...activities };
}

test.describe("activities tabs", () => {
    test("the tabs count the teacher's activities and live in the URL", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const { "not-started": ongoing, finished, archived } = await makeActivities(
            teacherApi, testInfo, "tabs", ["not-started", "finished", "archived"]);
        const counts = await tabCounts(teacherApi);

        const activities = new TeacherActivities(page, t);
        await activities.open();
        for (const [tab, count] of Object.entries(counts)) {
            await activities.expectTabCount(tab, count);
        }
        await activities.expectCurrentTab("ongoing");
        await activities.expectQuery({});
        await expect(activities.rowLink(ongoing.description)).toBeVisible();
        await expect(activities.rowLink(finished.description)).toBeHidden();

        await activities.selectTab("finished");
        await activities.expectQuery({ tab: "finished" });
        await expect(activities.rowLink(finished.description)).toBeVisible();
        await expect(activities.rowLink(ongoing.description)).toBeHidden();

        await activities.selectTab("archived");
        await activities.expectQuery({ tab: "archived" });
        await expect(activities.rowLink(archived.description)).toBeVisible();
        await expect(activities.rowLink(finished.description)).toBeHidden();

        // Back returns to the previous tab, and a reload keeps the tab.
        await page.goBack();
        await activities.expectQuery({ tab: "finished" });
        await activities.expectCurrentTab("finished");
        await page.reload();
        await activities.expectLoaded();
        await activities.expectCurrentTab("finished");
        await expect(activities.rowLink(finished.description)).toBeVisible();

        await activities.selectTab("ongoing");
        await activities.expectQuery({});

        // The URL opens a tab directly.
        await activities.open({ tab: "archived" });
        await activities.expectCurrentTab("archived");
        await expect(activities.rowLink(archived.description)).toBeVisible();
    });

    test("an old /home#!/activities bookmark opens the React page with its query", async ({
        page, t,
    }) => {
        const activities = new TeacherActivities(page, t);
        await page.goto(legacyHomeUrl("/activities", { tab: "finished" }));
        await expect.poll(() => new URL(page.url()).pathname).toBe("/teacher/activities");
        // `GET /home` redirects to /teacher/ and the React app reads the
        // fragment (#1622): the address bar shows the React URL, no `#!`.
        expect(new URL(page.url()).hash).toBe("");
        await activities.expectLoaded();
        await activities.expectQuery({ tab: "finished" });
        await activities.expectCurrentTab("finished");
    });

    test("the head links to launching an activity and to the designs", async ({
        page, t,
    }) => {
        const activities = new TeacherActivities(page, t);
        await activities.open();
        await activities.launchLink.click();
        await expectRoute(page, "/activities/new");

        await activities.open();
        await activities.designsLink.click();
        await expectRoute(page, "/designs");
    });
});

test.describe("activities filters", () => {
    test("the status chips and the search live in the URL", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const { stamp, "not-started": waiting, "in-progress": running } = await makeActivities(
            teacherApi, testInfo, "filters", ["not-started", "in-progress"]);

        const activities = new TeacherActivities(page, t);
        await activities.open();
        await activities.search(stamp);
        await activities.expectQuery({ q: stamp });
        await expect(activities.rowLink(waiting.description)).toBeVisible();
        await expect(activities.rowLink(running.description)).toBeVisible();
        await expect(activities.bodyRows).toHaveCount(2);
        await expect(activities.showing(2, 2)).toBeVisible();

        // Each row's status, as the Estado column says it.
        const statusOf = name => activities.cell(name, "activities_col_status");
        await expect(await statusOf(waiting.description))
            .toContainText(t("activities_status_not_started"));
        const phaseLabel = t("activity_bar_phase_label", {
            number: 1, total: 2, mode: t("activity_bar_phase_mode_individual"),
        });
        await expect(await statusOf(running.description)).toContainText(phaseLabel);

        // "Todas" is on; "Sin iniciar" counts the tab's activities not
        // started, whatever the search.
        await expect(activities.statusChip("all")).toHaveAttribute("aria-pressed", "true");
        await expect(activities.statusChip("not-started")).toHaveAccessibleName(
            new RegExp(`^${t("activities_filter_not_started")} · \\d+$`));

        await activities.statusChip("not-started").click();
        await activities.expectQuery({ status: "not-started", q: stamp });
        await expect(activities.statusChip("not-started")).toHaveAttribute("aria-pressed", "true");
        await expect(activities.rowLink(waiting.description)).toBeVisible();
        await expect(activities.rowLink(running.description)).toBeHidden();
        await expect(activities.showing(1, 1, "activities_filter_showing_not_started"))
            .toBeVisible();

        await activities.statusChip("in-progress").click();
        await activities.expectQuery({ status: "in-progress", q: stamp });
        await expect(activities.rowLink(running.description)).toBeVisible();
        await expect(activities.rowLink(waiting.description)).toBeHidden();

        // A reload keeps the search and the chip.
        await page.reload();
        await activities.expectLoaded();
        await expect(activities.searchBox).toHaveValue(stamp);
        await expect(activities.statusChip("in-progress")).toHaveAttribute("aria-pressed", "true");
        await expect(activities.rowLink(running.description)).toBeVisible();
        await expect(activities.rowLink(waiting.description)).toBeHidden();

        // A search that matches nothing says so, and "Quitar filtros" clears
        // the search and the chip.
        await activities.search(`${stamp} nothing-matches`);
        await expect(activities.noMatches("activities_filter_no_matches")).toBeVisible();
        await activities.clearFiltersButton("activities_filter_clear").click();
        await activities.expectQuery({});
        await expect(activities.searchBox).toHaveValue("");
        await expect(activities.statusChip("all")).toHaveAttribute("aria-pressed", "true");
    });

    test("the search covers the code, and switching tabs clears it", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const { "not-started": waiting, finished } = await makeActivities(
            teacherApi, testInfo, "search", ["not-started", "finished"]);

        const activities = new TeacherActivities(page, t);
        await activities.open({ q: waiting.code });
        await expect(activities.searchBox).toHaveValue(waiting.code);
        await expect(activities.rowLink(waiting.description)).toBeVisible();

        // Switching tabs clears the search.
        await activities.selectTab("finished");
        await activities.expectQuery({ tab: "finished" });
        await expect(activities.searchBox).toHaveValue("");

        // "Terminadas" has the search only, and its own no-matches line.
        await expect(activities.statusChips).toBeHidden();
        await activities.search(finished.description);
        await activities.expectQuery({ tab: "finished", q: finished.description });
        await expect(activities.rowLink(finished.description)).toBeVisible();
        await activities.search(`${finished.description} nothing-matches`);
        await expect(activities.noMatches("activities_search_no_matches")).toBeVisible();
        await activities.clearFiltersButton("activities_search_clear").click();
        await activities.expectQuery({ tab: "finished" });
    });

    test("\"Mostrar más\" shows twenty more rows", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const stamp = uniqueTitle(testInfo, "show more");
        const designId = await api.createDesign(teacherApi, api.twoPhaseDesign(stamp));
        for (let number = 1; number <= 21; number += 1) {
            await api.launchActivity(teacherApi, {
                designId, name: stamp, description: `${stamp} ${number}`,
            });
        }

        const activities = new TeacherActivities(page, t);
        await activities.open({ q: stamp });
        await expect(activities.bodyRows).toHaveCount(20);
        await expect(activities.showing(20, 21)).toBeVisible();

        await activities.showMoreButton.click();
        await expect(activities.bodyRows).toHaveCount(21);
        await expect(activities.showing(21, 21)).toBeVisible();
        await expect(activities.showMoreButton).toBeHidden();
        // Newest first: the last one launched leads.
        await expect(activities.bodyRows.first()).toContainText(`${stamp} 21`);
    });
});

test.describe("activities rows", () => {
    test("each tab's row has its columns, its visible action and its menu", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const { "not-started": ongoing, finished, archived } = await makeActivities(
            teacherApi, testInfo, "rows", ["not-started", "finished", "archived"]);

        const activities = new TeacherActivities(page, t);
        await activities.open({ q: ongoing.description });
        const ongoingRow = activities.row(ongoing.description);
        await expect(ongoingRow).toContainText(t("activities_meta_no_case"));
        await expect(await activities.cell(ongoing.description, "activities_col_participants"))
            .toHaveText(t("activities_participants_none"));
        await expect(await activities.cell(ongoing.description, "activities_col_code"))
            .toContainText(ongoing.code);
        await expect(activities.copyCodeButton(ongoing.code)).toBeVisible();
        await expect(activities.rowAction(ongoing.description, "activities_action_open_dashboard"))
            .toBeVisible();

        await activities.openRowMenu(ongoing.description);
        await activities.expectMenuEntries([
            "activities_action_copy_code",
            "activities_action_reports",
            "activities_action_view_design",
            "activities_action_view_case",
        ]);
        await activities.expectMenuEntryEnabled("activities_action_copy_code");
        await activities.expectMenuEntryEnabled("activities_action_view_design");
        await activities.expectMenuEntryDisabled("activities_action_view_case",
            "activities_meta_no_case");
        await activities.closeMenu();

        await activities.open({ tab: "finished", q: finished.description });
        await expect(activities.copyCodeButton(finished.code)).toBeHidden();
        await expect(activities.rowAction(finished.description, "activities_action_reports"))
            .toBeVisible();
        await activities.openRowMenu(finished.description);
        await activities.expectMenuEntries([
            "activities_action_open_dashboard",
            "activities_action_launch_again",
            "activities_action_view_design",
            "activities_action_archive",
        ]);
        await activities.closeMenu();

        await activities.open({ tab: "archived", q: archived.description });
        await expect(activities.rowAction(archived.description, "activities_action_restore"))
            .toBeVisible();
        await activities.openRowMenu(archived.description);
        await activities.expectMenuEntries([
            "activities_action_reports",
            "activities_action_open_dashboard",
            "activities_action_view_design",
        ]);
        await activities.closeMenu();
    });

    test("a row without a code or a design disables the entries that need them", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const { "not-started": ongoing, finished } = await makeActivities(
            teacherApi, testInfo, "no design", ["not-started", "finished"]);
        // The server always gives both; the page's list is changed to lose
        // them, as for an activity whose design is gone.
        const mine = new Set([ongoing.sessionId, finished.sessionId]);
        const activities = new TeacherActivities(page, t);
        await activities.showActivities(listed => listed.map(activity => (
            mine.has(Number(activity.sessionId))
                ? { ...activity, code: "", designId: null }
                : activity)));

        await activities.open({ q: ongoing.description });
        await expect(activities.copyCodeButton(ongoing.code)).toBeHidden();
        await activities.openRowMenu(ongoing.description);
        await activities.expectMenuEntryDisabled("activities_action_copy_code",
            "activities_menu_no_code");
        await activities.expectMenuEntryDisabled("activities_action_view_design",
            "activities_menu_no_design");
        await activities.closeMenu();

        await activities.open({ tab: "finished", q: finished.description });
        await activities.openRowMenu(finished.description);
        await activities.expectMenuEntryDisabled("activities_action_launch_again",
            "activities_menu_no_design");
        await activities.expectMenuEntryDisabled("activities_action_view_design",
            "activities_menu_no_design");
        await activities.closeMenu();
    });

    test("the row actions open the dashboard, the reports and the design", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const { "not-started": ongoing, finished } = await makeActivities(
            teacherApi, testInfo, "actions", ["not-started", "finished"]);
        const activities = new TeacherActivities(page, t);
        const reportsHeading = page.getByRole("heading", {
            level: 2, name: t("activity_reports_title"),
        });

        await activities.open({ q: ongoing.description });
        await activities.rowAction(ongoing.description, "activities_action_open_dashboard").click();
        await expect.poll(() => new URL(page.url()).pathname)
            .toBe(dashboardPath(ongoing.sessionId));

        await activities.open({ q: ongoing.description });
        await activities.rowLink(ongoing.description).click();
        await expect.poll(() => new URL(page.url()).pathname)
            .toBe(dashboardPath(ongoing.sessionId));

        await activities.open({ q: ongoing.description });
        await activities.runRowMenuAction(ongoing.description, "activities_action_reports");
        await expectRoute(page, `/activities/${ongoing.sessionId}/reports`);
        await expect(reportsHeading).toBeVisible();

        await activities.open({ q: ongoing.description });
        await activities.runRowMenuAction(ongoing.description, "activities_action_view_design");
        await expectRoute(page, `/designs/${ongoing.designId}`);

        await activities.open({ tab: "finished", q: finished.description });
        await activities.rowAction(finished.description, "activities_action_reports").click();
        await expectRoute(page, `/activities/${finished.sessionId}/reports`);
        await expect(reportsHeading).toBeVisible();

        await activities.open({ tab: "finished", q: finished.description });
        await activities.runRowMenuAction(finished.description, "activities_action_launch_again");
        await expectRoute(page, `/activities/new/${finished.designId}`);
        await expect(page.getByRole("heading", { level: 2, name: t("launch_activity_title") }))
            .toBeVisible();

        await activities.open({ tab: "finished", q: finished.description });
        await activities.runRowMenuAction(finished.description, "activities_action_open_dashboard");
        await expect.poll(() => new URL(page.url()).pathname)
            .toBe(dashboardPath(finished.sessionId));
    });

    test("\"Ver caso\" opens the case of an activity whose design has one", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const stamp = uniqueTitle(testInfo, "case");
        const caseId = await designApi.createCase(teacherApi, `${stamp} case`);
        const designId = await designApi.createDesign(teacherApi,
            api.twoPhaseDesign(stamp), { caseId });
        const activity = await makeActivity(teacherApi, {
            name: stamp, description: `${stamp} description`, designId,
        });

        const activities = new TeacherActivities(page, t);
        await activities.open({ q: activity.description });
        await expect(activities.row(activity.description)).toContainText(`${stamp} case`);
        await activities.openRowMenu(activity.description);
        await activities.expectMenuEntryEnabled("activities_action_view_case");
        await activities.menuEntry("activities_action_view_case").click();
        await expectRoute(page, `/cases/${caseId}`);
    });

    test("copying the code puts it on the clipboard and says so", async ({
        page, context, t, teacherApi,
    }, testInfo) => {
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        const { "not-started": ongoing } = await makeActivities(
            teacherApi, testInfo, "copy", ["not-started"]);
        const activities = new TeacherActivities(page, t);
        const copied = t("activities_notice_code_copied");
        const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

        await activities.open({ q: ongoing.description });
        await page.evaluate(() => navigator.clipboard.writeText(""));
        await activities.copyCodeButton(ongoing.code).click();
        await expect(activities.notice(copied)).toBeVisible();
        await expect.poll(clipboard).toBe(ongoing.code);

        // The menu's entry copies it too.
        await page.evaluate(() => navigator.clipboard.writeText(""));
        await activities.notice(copied)
            .getByRole("button", { name: t("activities_notice_dismiss") }).click();
        await expect(activities.notice(copied)).toBeHidden();
        await activities.runRowMenuAction(ongoing.description, "activities_action_copy_code");
        await expect(activities.notice(copied)).toBeVisible();
        await expect.poll(clipboard).toBe(ongoing.code);
    });
});

test.describe("archive and restore", () => {
    test("archiving a finished activity can be undone, and its notice opens Archivadas",
        async ({ page, t, teacherApi }, testInfo) => {
            const { finished } = await makeActivities(
                teacherApi, testInfo, "archive", ["finished"]);
            const isArchived = async () =>
                (await api.listedActivity(teacherApi, finished.sessionId)).archived;
            const activities = new TeacherActivities(page, t);
            const archivedMessage = activities.archivedMessage(finished.titleText);
            const restoredMessage = activities.restoredMessage(finished.titleText);

            await activities.open({ tab: "finished", q: finished.description });
            await activities.runRowMenuAction(finished.description, "activities_action_archive");
            await expect(activities.notice(archivedMessage)).toBeVisible();
            await expect.poll(isArchived).toBe(true);
            await expect(activities.rowLink(finished.description)).toBeHidden();
            const showArchived = activities.noticeAction(archivedMessage,
                "activities_notice_show_archived");
            await expect(showArchived).toBeVisible();

            // "Deshacer" restores it in place; on Terminadas the notice has
            // no "Ver en Terminadas".
            await activities.noticeAction(archivedMessage, "activities_notice_undo").click();
            await expect(activities.notice(restoredMessage)).toBeVisible();
            await expect.poll(isArchived).toBe(false);
            await expect(activities.rowLink(finished.description)).toBeVisible();
            await expect(activities.noticeAction(restoredMessage,
                "activities_notice_show_finished")).toBeHidden();

            // Archived again, the notice's "Ver Archivadas" opens that tab.
            await activities.runRowMenuAction(finished.description, "activities_action_archive");
            await showArchived.click();
            await activities.expectCurrentTab("archived");
            await activities.expectQuery({ tab: "archived" });
            await expect(activities.rowLink(finished.description)).toBeVisible();
        });

    test("restoring an archived activity says so, and its notice opens Terminadas", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const { archived } = await makeActivities(teacherApi, testInfo, "restore", ["archived"]);
        const activities = new TeacherActivities(page, t);
        const restoredMessage = activities.restoredMessage(archived.titleText);

        await activities.open({ tab: "archived", q: archived.description });
        await activities.rowAction(archived.description, "activities_action_restore").click();
        await expect(activities.notice(restoredMessage)).toBeVisible();
        await expect.poll(async () =>
            (await api.listedActivity(teacherApi, archived.sessionId)).archived).toBe(false);
        await expect(activities.rowLink(archived.description)).toBeHidden();

        await activities.noticeAction(restoredMessage, "activities_notice_show_finished").click();
        await activities.expectCurrentTab("finished");
        await activities.expectQuery({ tab: "finished" });
        await expect(activities.rowLink(archived.description)).toBeVisible();
    });
});

test.describe("activities empty page", () => {
    test("a teacher without activities or designs sees the steps to a first activity", async ({
        page, t,
    }) => {
        const activities = new TeacherActivities(page, t);
        await activities.showActivities([], { designs: [] });
        await activities.open();

        for (const tab of ["ongoing", "finished", "archived"]) {
            await activities.expectTabCount(tab, 0);
        }
        await expect(activities.emptyPage).toBeVisible();
        await expect(activities.emptyPage).toContainText(t("activities_empty_page_intro"));
        const steps = activities.emptyPageSteps;
        await expect(steps).toHaveCount(2);
        await expect(steps.nth(0)).toContainText(t("activities_empty_page_design_title"));
        await expect(steps.nth(1)).toContainText(t("activities_empty_page_launch_title"));

        await steps.nth(0).getByRole("link", { name: t("designs_new") }).click();
        await expectRoute(page, "/designs/new");

        await activities.open();
        await activities.emptyPageSteps.nth(1)
            .getByRole("link", { name: t("activities_launch") }).click();
        await expectRoute(page, "/activities/new");
    });

    test("a teacher with a design ready to launch sees only the launch step", async ({
        page, t, teacherApi,
    }, testInfo) => {
        // A complete design of the teacher's, ready to launch.
        await api.createDesign(teacherApi, api.twoPhaseDesign(uniqueTitle(testInfo, "ready")));
        const activities = new TeacherActivities(page, t);
        await activities.showActivities([]);
        await activities.open();

        await expect(activities.emptyPage).toBeVisible();
        await expect(activities.emptyPageSteps).toHaveCount(1);
        await expect(activities.emptyPageSteps.first())
            .toContainText(t("activities_empty_page_launch_title"));
        await expect(activities.emptyPage.getByRole("link", { name: t("designs_new") }))
            .toBeHidden();
    });

    test("with no activity in progress, En curso says so", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const { finished } = await makeActivities(
            teacherApi, testInfo, "none ongoing", ["finished"]);
        const activities = new TeacherActivities(page, t);
        await activities.showActivities(listed => listed
            .filter(activity => Number(activity.sessionId) === finished.sessionId));
        await activities.open();

        await activities.expectTabCount("ongoing", 0);
        await activities.expectTabCount("finished", 1);
        await expect(activities.emptyPage).toBeHidden();
        await expect(page.getByRole("main").getByText(t("activities_empty_ongoing")))
            .toBeVisible();
        expect(currentRoute(page).path).toBe("/activities");
    });
});
