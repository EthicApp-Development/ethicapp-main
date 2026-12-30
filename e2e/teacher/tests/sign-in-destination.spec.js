// Where a signed-in teacher lands (#1584, epic #1503): the React home at
// `/teacher/`. smoke.spec.js signs in through the sign-in page; these tests
// take the other ways in with the suite's signed-in teacher.
//
// An impersonation started from the management console also lands on
// `/teacher/`, and its stop returns to `/mng/users`. The console asks the
// administrator for a reCAPTCHA token before it starts one, which a headless
// browser cannot give, so the suite leaves that flow to the endpoints' node
// tests (ethicapp/backend/controllers/users/__tests__/impersonation,
// management-console/backend/routes/__tests__/users.routes) and to a check
// by hand.
import { test, expect } from "../support/fixtures.js";
import { TeacherHome } from "../support/home.js";

test.describe("sign-in destination", () => {
    test("a teacher who opens the student app lands on the teacher home", async ({ page, t }) => {
        await page.goto("/student/");

        await expect(page).toHaveURL(/\/teacher\/$/);
        await expect(new TeacherHome(page, t).heading).toBeVisible();
    });

    test("a signed-in teacher who opens the sign-in page lands on the teacher home", async ({
        page, t,
    }) => {
        await page.goto("/auth/login");

        await expect(page).toHaveURL(/\/teacher\/$/);
        await expect(new TeacherHome(page, t).heading).toBeVisible();
    });
});
