// Characterization tests of the teacher's home: its six cards and where they
// lead, "Actividades en curso" and "Terminadas recientemente" with their
// counts, links and row actions, and the home of a teacher without
// activities. Written against the AngularJS home (`/home#!/`, epic #1093) for
// epic #1503, they run against the React home at `/teacher/` (#1584): only
// support/home.js changed, and an old bookmark's redirect is checked here.
//
// The home lists the newest activities first, so the activities a test
// launches just before opening it lead its lists.
import { test, expect } from "../support/fixtures.js";
import * as api from "../support/activity-api.js";
import { makeActivity, uniqueTitle } from "../support/activity-data.js";
import { TeacherHome, HOME_CARDS } from "../support/home.js";
import { TeacherActivities } from "../support/activities.js";
import { expectRoute, routeOf } from "../support/app-routes.js";
import { dashboardPath } from "../support/dashboard.js";

// How many activities the Activities page lists in En curso, how many of
// them are not started, and how many in Terminadas, by the API's account.
async function activityCounts(teacherApi) {
    const counts = { ongoing: 0, notStarted: 0, finished: 0 };
    for (const activity of await api.listActivities(teacherApi)) {
        if (activity.archived === true) {
            continue;
        }
        if (Number(activity.status) === 3) {
            counts.finished += 1;
        } else {
            counts.ongoing += 1;
            // Not started: not in progress, and no phase started yet.
            if (Number(activity.status) !== 2 && !(Number(activity.currentPhase?.number) >= 1)) {
                counts.notStarted += 1;
            }
        }
    }
    return counts;
}

// The route of a link, as `routeOf` reads its href.
async function linkRoute(link) {
    const { path, params } = routeOf(await link.getAttribute("href"));
    return { path, query: Object.fromEntries(params) };
}

test.describe("home URL", () => {
    for (const url of ["/home#!/", "/home"]) {
        test(`an old ${url} bookmark opens the React home`, async ({ page, t }) => {
            await page.goto(url);
            await expect(page).toHaveURL(/\/teacher\/$/);
            const home = new TeacherHome(page, t);
            await expect(home.heading).toBeVisible();
        });
    }
});

test.describe("home cards", () => {
    for (const { key, route } of HOME_CARDS) {
        test(`the "${key}" card opens ${route}`, async ({ page, t }) => {
            const home = new TeacherHome(page, t);
            await home.open();
            await home.card(key).click();
            await expectRoute(page, route);
        });
    }
});

test.describe("home activities", () => {
    test("Actividades en curso leads with the newest activities, with counts and links", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const stamp = uniqueTitle(testInfo, "home ongoing");
        const waiting = await makeActivity(teacherApi, {
            name: `${stamp} waiting`, description: `${stamp} waiting description`,
        });
        const running = await makeActivity(teacherApi, {
            name:        `${stamp} running`, description: `${stamp} running description`,
            state:       "in-progress",
        });
        const counts = await activityCounts(teacherApi);

        const home = new TeacherHome(page, t);
        await home.open();
        const rows = home.bodyRows(home.ongoingSection);
        await expect(rows).toHaveCount(Math.min(counts.ongoing, 5));
        await expect(rows.nth(0)).toContainText(running.description);
        await expect(rows.nth(1)).toContainText(waiting.description);
        await expect(home.ongoing.copyCodeButton(waiting.code)).toBeVisible();
        await expect(home.ongoingSection).toContainText(
            t("activities_showing", { shown: Math.min(counts.ongoing, 5), total: counts.ongoing }));

        // The counts link to the Activities page.
        await expect(home.ongoingCountLink).toHaveText(String(counts.ongoing));
        expect(await linkRoute(home.ongoingCountLink)).toEqual({ path: "/activities", query: {} });
        await expect(home.notStartedLink)
            .toHaveText(`${t("activities_filter_not_started")} ${counts.notStarted}`);
        expect(await linkRoute(home.notStartedLink))
            .toEqual({ path: "/activities", query: { status: "not-started" } });
        const viewAll = home.viewAllLink(home.ongoingSection, "home_activities_view_ongoing",
            counts.ongoing);
        expect(await linkRoute(viewAll)).toEqual({ path: "/activities", query: {} });

        await home.notStartedLink.click();
        const activities = new TeacherActivities(page, t);
        await activities.expectLoaded();
        await activities.expectQuery({ status: "not-started" });
        await expect(activities.statusChip("not-started")).toHaveAttribute("aria-pressed", "true");

        // A row's visible action opens the dashboard.
        await home.open();
        await home.ongoing.rowAction(running.description, "activities_action_open_dashboard")
            .click();
        await expect.poll(() => new URL(page.url()).pathname)
            .toBe(dashboardPath(running.sessionId));
    });

    test("Terminadas recientemente leads with the newest finished activities", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const stamp = uniqueTitle(testInfo, "home finished");
        const finished = await makeActivity(teacherApi, {
            name: stamp, description: `${stamp} description`, state: "finished",
        });
        const counts = await activityCounts(teacherApi);

        const home = new TeacherHome(page, t);
        await home.open();
        const rows = home.bodyRows(home.finishedSection);
        await expect(rows).toHaveCount(Math.min(counts.finished, 3));
        await expect(rows.nth(0)).toContainText(finished.description);
        await expect(home.finishedCountLink(counts.finished)).toHaveText(String(counts.finished));
        expect(await linkRoute(home.finishedCountLink(counts.finished)))
            .toEqual({ path: "/activities", query: { tab: "finished" } });
        const viewAll = home.viewAllLink(home.finishedSection, "home_activities_view_finished",
            counts.finished);
        expect(await linkRoute(viewAll))
            .toEqual({ path: "/activities", query: { tab: "finished" } });

        await home.finished.rowAction(finished.description, "activities_action_reports").click();
        await expectRoute(page, `/activities/${finished.sessionId}/reports`);
    });

    test("archiving from the home says so and links to Archivadas", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const stamp = uniqueTitle(testInfo, "home archive");
        const finished = await makeActivity(teacherApi, {
            name: stamp, description: `${stamp} description`, state: "finished",
        });

        const home = new TeacherHome(page, t);
        await home.open();
        const message = home.finished.archivedMessage(finished.titleText);
        await home.finished.runRowMenuAction(finished.description, "activities_action_archive");
        await expect(home.finished.notice(message)).toBeVisible();
        await expect.poll(async () =>
            (await api.listedActivity(teacherApi, finished.sessionId)).archived).toBe(true);
        await expect(home.finished.rowLink(finished.description)).toBeHidden();

        await home.finished.noticeAction(message, "activities_notice_show_archived").click();
        const activities = new TeacherActivities(page, t);
        await activities.expectLoaded();
        await activities.expectQuery({ tab: "archived" });
        await expect(activities.rowLink(finished.description)).toBeVisible();
    });

    test("a teacher without activities sees the Activities page's empty page", async ({
        page, t,
    }) => {
        const home = new TeacherHome(page, t);
        await home.showActivities([]);
        await home.open();

        await expect(home.emptyPage).toBeVisible();
        await expect(home.finishedSection).toHaveCount(0);
        await expect(home.ongoingCountLink).toHaveCount(0);
    });

    test("a teacher with only finished activities is told none is in progress", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const stamp = uniqueTitle(testInfo, "home none ongoing");
        const finished = await makeActivity(teacherApi, {
            name: stamp, description: `${stamp} description`, state: "finished",
        });
        const home = new TeacherHome(page, t);
        await home.showActivities(listed => listed
            .filter(activity => Number(activity.sessionId) === finished.sessionId));
        await home.open();

        await expect(home.noneOngoing).toBeVisible();
        await expect(home.emptyPage).toBeHidden();
        await expect(home.bodyRows(home.finishedSection)).toHaveCount(1);
        const launch = home.ongoingSection.getByRole("link", { name: t("activities_launch") });
        await launch.click();
        await expectRoute(page, "/activities/new");
        await expect(page.getByRole("heading", { level: 2, name: t("launch_activity_title") }))
            .toBeVisible();
    });
});
