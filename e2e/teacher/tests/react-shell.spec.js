// The React teacher shell (#1511, epic #1501): the round trip between the
// AngularJS app and the React placeholder under /teacher/, both drawn in the
// same shell, and the session expiry on both sides.
import { test, expect } from "../support/fixtures.js";

// The AngularJS sidebar links to the React shell outside production only
// (backend/controllers/teacher-home.js); the development stack shows it.
async function reactShellLink(page, t) {
    const navigation = page.getByRole("navigation", { name: t("teacher_shell_navigation") });
    // The sidebar's names are translated once the catalog loads: wait for
    // them before counting the link, or a slow catalog reads as no link.
    await expect(navigation.getByRole("link", { name: t("nav_pill_title_home"), exact: true }))
        .toBeVisible();
    return navigation.getByRole("link", { name: t("teacher_shell_react_preview"), exact: true });
}

test.describe("React shell", () => {
    test("opens from the AngularJS app in the same shell, and its links lead back", async ({
        page, t, teacherApi, consoleErrors,
    }) => {
        const { data: profile } = await (await teacherApi.get("/users/profile")).json();
        const fullName = `${profile.firstname ?? ""} ${profile.lastname ?? ""}`.trim();
        const displayName = fullName || profile.name;

        await page.goto("/home");
        const link = await reactShellLink(page, t);
        test.skip(await link.count() === 0, "The stack runs with NODE_ENV=production.");
        await link.click();

        await expect(page).toHaveURL(/\/teacher\/$/);
        await expect(page.getByRole("heading", { level: 1, name: "EthicApp" })).toBeVisible();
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

        // Back to an AngularJS section by a full navigation.
        await navigation.getByRole("link", { name: t("nav_pill_title_cases"), exact: true })
            .click();
        await expect(page).toHaveURL(/\/home#!\/cases$/);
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
    // Both apps answer an API call that finds the session expired with the
    // same notice, then go to a plain sign-in page.
    for (const { name, path } of [
        { name: "AngularJS", path: "/home" },
        { name: "React", path: "/teacher/" },
    ]) {
        test(`the ${name} app shows the notice and goes to sign-in`, async ({ page, t }) => {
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
