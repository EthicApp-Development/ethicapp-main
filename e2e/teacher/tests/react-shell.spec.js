// The React teacher shell (#1511, epic #1501), its links and the session
// expiry, and the old links into the AngularJS app (#1622, epic #1506):
// `GET /home` redirects to /teacher/, the browser keeps the `#!<route>`
// fragment, and the React app replaces it with the React route it names
// before its router starts, without a new history entry.
import { test, expect } from "../support/fixtures.js";
import * as caseApi from "../support/case-api.js";
import { uniqueTitle } from "../support/activity-data.js";
import { expectRoute, reactUrl } from "../support/app-routes.js";
import { TeacherHome } from "../support/home.js";
import { TeacherActivities } from "../support/activities.js";
import { TeacherCases } from "../support/cases.js";
import { TeacherCaseView } from "../support/case-view.js";
import { TeacherCaseForm } from "../support/case-form.js";
import { TeacherDesigns } from "../support/designs.js";
import { TeacherReports } from "../support/reports.js";
import { BASE_URL } from "../support/environment.js";

/** The full URL the browser shows for a React route, `/cases` → `http://…/teacher/cases`. */
function shownUrl(route, query) {
    return new URL(reactUrl(route, query), BASE_URL).href;
}

test.describe("React shell", () => {
    test("opens on the home from an old AngularJS error page, and its links lead around", async ({
        page, t, teacherApi, consoleErrors,
    }) => {
        const { data: profile } = await (await teacherApi.get("/users/profile")).json();
        const fullName = `${profile.firstname ?? ""} ${profile.lastname ?? ""}`.trim();
        const displayName = fullName || profile.name;

        // The AngularJS error pages are gone: an old link to one opens the
        // React home (#1622).
        await page.goto("/home#!/error/404");

        await expect(page).toHaveURL(shownUrl("/"));
        await expect(page.getByRole("heading", { level: 2, name: t("teacher_workbench") }))
            .toBeVisible();
        const banner = page.getByRole("banner");
        await expect(banner.getByRole("link", { name: displayName }))
            .toHaveAttribute("href", "/teacher/profile");
        await expect(banner.getByRole("link", { name: t("exitEthicapp") }))
            .toHaveAttribute("href", "/logout");
        await expect(banner.getByRole("button", { name: t("back_to_management_console") }))
            .toHaveCount(0);

        const navigation = page.getByRole("navigation", { name: t("teacher_shell_navigation") });
        await expect(navigation.getByRole("link")).toHaveText([
            t("nav_pill_title_home"),
            t("nav_pill_title_launch_activity"),
            t("nav_pill_title_activities"),
            t("nav_pill_title_designs"),
            t("nav_pill_title_cases"),
        ]);
        await page.waitForLoadState("networkidle");

        // Designs is a React section (#1561), reached through the router.
        await navigation.getByRole("link", { name: t("nav_pill_title_designs"), exact: true })
            .click();
        await expect(page).toHaveURL(/\/teacher\/designs$/);
        const main = page.getByRole("main");
        await expect(main.getByRole("heading", { level: 2, name: t("designs_page_title") }))
            .toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(/\/teacher\/$/);

        // Cases is a React section too (#1604), reached through the router.
        await navigation.getByRole("link", { name: t("nav_pill_title_cases"), exact: true })
            .click();
        await expect(page).toHaveURL(/\/teacher\/cases$/);
        await expect(main.getByRole("heading", { level: 2, name: t("cases_page_title") }))
            .toBeVisible();

        // And to the profile, from the React top bar: a React page since
        // #1583, reached through the router.
        await page.goBack();
        await expect(page).toHaveURL(/\/teacher\/$/);
        await page.getByRole("banner").getByRole("link", { name: displayName }).click();
        await expect(page).toHaveURL(/\/teacher\/profile$/);
        await expect(page.getByRole("combobox", { name: t("preferred_language") })).toBeVisible();

        await page.waitForLoadState("networkidle");
        expect(consoleErrors).toEqual([]);
    });

    test("collapses its sidebar to icons, which keep their names", async ({ page, t }) => {
        await page.goto("/teacher/");
        const toggle = page.getByRole("banner")
            .getByRole("button", { name: t("teacher_shell_toggle_navigation") });
        const navigation = page.getByRole("navigation", { name: t("teacher_shell_navigation") });
        const cases = navigation
            .getByRole("link", { name: t("nav_pill_title_cases"), exact: true });
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        const wide = (await cases.boundingBox()).width;

        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(cases).toBeVisible();
        await expect.poll(async () => (await cases.boundingBox()).width).toBeLessThan(wide / 2);

        await toggle.press("Enter");
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
    });
});

test.describe("session expiry", () => {
    // The app answers an API call that finds the session expired with a
    // notice, then goes to a plain sign-in page, also when an old link
    // opened it.
    for (const { name, path } of [
        { name: "the React app", path: "/teacher/" },
        { name: "an old /home#! link", path: "/home#!/cases" },
    ]) {
        test(`${name} shows the notice and goes to sign-in`, async ({ page, t }) => {
            await page.route(/\/users\/profile(\?.*)?$/, route => route.fulfill({
                status:      401,
                contentType: "application/json",
                body:        JSON.stringify({ status: "err", message: "Unauthorized" }),
            }));

            await page.goto(path);
            await expect(page.getByText(t("session_expired_notice"))).toBeVisible();
            await expect(page.getByRole("link", { name: t("session_expired_sign_in_now") }))
                .toHaveAttribute("href", "/auth/login");
            await expect(page).toHaveURL(/\/auth\/login$/);
        });
    }
});

test.describe("old /home#! links", () => {
    test("land on their React URLs with the query, with no #! and no way back to /home", async ({
        page, t, teacherApi, launchActivity,
    }, testInfo) => {
        const caseTitle = uniqueTitle(testInfo, "old link");
        const caseId = await caseApi.createCase(teacherApi, caseTitle);
        const activity = await launchActivity();

        const home = new TeacherHome(page, t);
        const activities = new TeacherActivities(page, t);
        const cases = new TeacherCases(page, t);
        const caseView = new TeacherCaseView(page, t);
        const caseForm = new TeacherCaseForm(page, t);
        const designs = new TeacherDesigns(page, t);
        const reports = new TeacherReports(page, t);

        const links = [
            { old: "/home", route: "/", shown: () => home.heading },
            { old: "/home#!/", route: "/", shown: () => home.heading },
            {
                old:   "/home#!/cases?tab=archived",
                route: "/cases",
                query: { tab: "archived" },
                shown: () => cases.heading,
            },
            {
                old:   `/home#!/cases/${caseId}`,
                route: `/cases/${caseId}`,
                shown: () => caseView.heading.filter({ hasText: caseTitle }),
            },
            {
                old:   "/home#!/cases/new",
                route: "/cases/new",
                shown: () => caseForm.heading.filter({ hasText: t("ethical_cases_new_title") }),
            },
            {
                old:   `/home#!/cases/${caseId}/edit`,
                route: `/cases/${caseId}/edit`,
                shown: () => caseForm.heading.filter({ hasText: caseTitle }),
            },
            {
                old:   `/home#!/designs/${activity.designId}`,
                route: `/designs/${activity.designId}`,
                shown: () => designs.viewerHeading,
            },
            {
                old:   `/home#!/activities/${activity.sessionId}/reports`,
                route: `/activities/${activity.sessionId}/reports`,
                shown: () => reports.heading,
            },
            {
                old:   "/home#!/activities?tab=finished",
                route: "/activities",
                query: { tab: "finished" },
                shown: () => activities.heading,
            },
        ];

        // Each link adds one history entry, its React URL: "Back" returns to
        // the page before it, never to /home.
        await page.goto(reactUrl("/profile"));
        let previous = shownUrl("/profile");
        for (const { old, route, query, shown } of links) {
            await page.goto(old);
            const expected = shownUrl(route, query);
            await expect(page, old).toHaveURL(expected);
            await expect(shown(), old).toBeVisible();
            expect(page.url(), old).not.toContain("#");

            await page.goBack();
            await expect(page, `back from ${old}`).toHaveURL(previous);
            await page.goForward();
            await expect(page, `forward to ${old}`).toHaveURL(expected);
            previous = expected;
        }
    });

    test("open the React home for a route no page holds", async ({ page, t }) => {
        const home = new TeacherHome(page, t);
        await page.goto(reactUrl("/profile"));
        await page.goto("/home#!/no/such/page?x=1");
        // The router's catch-all navigates to its index, which React Router
        // writes as `/teacher`, without the trailing slash.
        await expectRoute(page, "/");
        expect(new URL(page.url()).hash).toBe("");
        await expect(home.heading).toBeVisible();

        await page.goBack();
        await expect(page).toHaveURL(shownUrl("/profile"));
    });
});
