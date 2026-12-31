// Smoke: a teacher signs in through the sign-in page, and the main pages of
// the teacher app load without console errors.
import { test, expect } from "../support/fixtures.js";
import { TEACHER } from "../support/environment.js";
import { authTranslator } from "../support/i18n.js";

test.describe("sign-in", () => {
    // A browser that has not signed in yet.
    test.use({ storageState: { cookies: [], origins: [] } });

    test("a teacher signs in on the sign-in page and lands on the teacher home", async ({
        page, appLocale, t, consoleErrors,
    }) => {
        const auth = await authTranslator(appLocale);

        await page.goto("/home");
        await expect(page).toHaveURL(/\/auth\/login/);
        await expect(page.getByRole("heading", { level: 1, name: auth("login.title") }))
            .toBeVisible();

        // The cookie notice opens over the form on a first visit.
        const cookieNotice = page.getByRole("dialog", { name: auth("cookieNotice.title") });
        await cookieNotice.getByRole("button", { name: auth("cookieNotice.acceptLabel") }).click();
        await expect(cookieNotice).toBeHidden();

        await page.getByRole("textbox", { name: auth("login.emailLabel") })
            .fill(TEACHER.username);
        await page.getByRole("textbox", { name: auth("login.passwordLabel") })
            .fill(TEACHER.password);
        await page.getByRole("button", { name: auth("login.submit"), exact: true }).click();

        // The React home (#1584).
        await expect(page).toHaveURL(/\/teacher\/$/);
        await expect(page.getByRole("heading", { level: 2, name: t("teacher_workbench") }))
            .toBeVisible();
        await page.waitForLoadState("networkidle");
        expect(consoleErrors).toEqual([]);
    });
});

test.describe("main pages", () => {
    // Each page through the teacher navigation, as a teacher reaches it.
    const pages = [
        // The React home (#1584), through the router: `/teacher`.
        {
            name:    "home",
            link:    "nav_pill_title_home",
            heading: "teacher_workbench",
            path:    /\/teacher\/?$/,
        },
        // The React Activities page (#1579).
        {
            name:    "activities",
            link:    "nav_pill_title_activities",
            heading: "activities_page_title",
            path:    /\/teacher\/activities$/,
        },
        // The React designs library (#1561).
        {
            name:    "designs",
            link:    "nav_pill_title_designs",
            heading: "designs_page_title",
            path:    /\/teacher\/designs$/,
        },
        // The React case library (#1604).
        {
            name:    "cases",
            link:    "nav_pill_title_cases",
            heading: "cases_page_title",
            path:    /\/teacher\/cases$/,
        },
    ];

    for (const { name, link, heading, path } of pages) {
        test(`the ${name} page loads without console errors`, async ({
            page, t, consoleErrors,
        }) => {
            await page.goto("/home");
            const navigation = page
                .getByRole("navigation", { name: t("teacher_shell_navigation") });
            await navigation.getByRole("link", { name: t(link), exact: true }).click();

            await expect(page).toHaveURL(path);
            const main = page.getByRole("main");
            await expect(main.getByRole("heading", { level: 2, name: t(heading) })).toBeVisible();
            // The page's own requests have settled, with their errors if any.
            await page.waitForLoadState("networkidle");
            expect(consoleErrors).toEqual([]);
        });
    }

    test("the profile page loads without console errors", async ({
        page, t, teacherApi, consoleErrors,
    }) => {
        const { data: profile } = await (await teacherApi.get("/users/profile")).json();
        await page.goto("/home");
        // The top bar's profile link is named by the avatar and the name.
        await page.getByRole("banner").getByRole("link", { name: profile.name }).click();

        await expect(page).toHaveURL(/\/teacher\/profile$/);
        await expect(page.getByRole("combobox", { name: t("preferred_language") })).toBeVisible();
        await page.waitForLoadState("networkidle");
        expect(consoleErrors).toEqual([]);
    });
});
