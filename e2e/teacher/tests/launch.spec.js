// Characterization tests of the launch wizard: step 1's design list, search,
// errors line and preview; step 2's description, earlier descriptions, time
// mode and AI services switch; the launch, which lands on the React
// dashboard, and what the wizard says when a launch request fails. Written
// against the AngularJS wizard (`/home#!/activities/new`, epic #965) for
// epic #1503, so the React wizard of sub-issue 05 (#1581) is checked against
// them before its routes switch: only support/launch.js changes then.
//
// Each test makes its own designs through the API, with titles unique to the
// run, the project and the test, and finds them with the wizard's search.
import { test, expect } from "../support/fixtures.js";
import * as activityApi from "../support/activity-api.js";
import * as api from "../support/design-api.js";
import { makeActivity, uniqueTitle } from "../support/activity-data.js";
import { TeacherLaunchWizard } from "../support/launch.js";
import { expectRoute } from "../support/app-routes.js";

// A complete two-phase design: an individual phase, then a team phase of
// three with chat, each with one question. `minutes` gives each phase that
// duration.
function completeDesign(title, { minutes = null, aiServiceId = null } = {}) {
    const timed = phase => (minutes === null ? phase : { ...phase, durationMinutes: minutes });
    let first = timed(api.individualPhase("Answer on your own.", [
        api.semanticDifferentialItem("First phase question"),
    ]));
    if (aiServiceId) {
        first = api.withAiService(first, aiServiceId);
    }
    return api.designDocument(title, [
        first,
        timed(api.teamPhase("Discuss with your group.", [
            api.semanticDifferentialItem("Second phase question"),
        ])),
    ]);
}

// A design with errors: its phase has no instructions.
function designWithErrors(title) {
    return api.designDocument(title, [
        api.individualPhase("", [api.semanticDifferentialItem("A question")]),
    ]);
}

// The teacher's own designs, not archived, that the wizard leaves out
// because they have errors, by the API's account.
async function designsWithErrors(teacherApi) {
    return (await api.listDesigns(teacherApi)).filter(design => design.userOwned === true
        && design.archived !== true && design.available !== false && design.complete !== true)
        .length;
}

// The session id of the React dashboard the browser is on.
async function dashboardSessionId(page) {
    await expect(page).toHaveURL(/\/teacher\/activities\/\d+$/);
    return Number(new URL(page.url()).pathname.match(/(\d+)$/)[1]);
}

test.describe("launch wizard step 1", () => {
    test("lists the teacher's launchable designs, with a search", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const stamp = uniqueTitle(testInfo, "list");
        const ready = `${stamp} ready`;
        const withErrors = `${stamp} errors`;
        const archived = `${stamp} archived`;
        await api.createDesign(teacherApi, completeDesign(ready));
        await api.createDesign(teacherApi, designWithErrors(withErrors));
        const archivedId = await api.createDesign(teacherApi, completeDesign(archived));
        await api.setDesignArchived(teacherApi, archivedId, true);
        const errorCount = await designsWithErrors(teacherApi);

        const wizard = new TeacherLaunchWizard(page, t);
        await wizard.openChooseStep();
        await expect(wizard.previewEmpty).toBeVisible();
        await expect(wizard.nextButton).toBeDisabled();

        // Only the complete design of the teacher's that is not archived.
        await wizard.search(stamp);
        await expect(wizard.designOption(ready)).toBeVisible();
        await expect(wizard.designOption(withErrors)).toHaveCount(0);
        await expect(wizard.designOption(archived)).toHaveCount(0);
        await expect(wizard.listCount(1)).toBeVisible();

        await wizard.search(`${stamp} nothing-matches`);
        await expect(wizard.noDesignsFound).toBeVisible();
        await expect(wizard.listCount(0)).toBeVisible();

        // The designs left out for their errors are counted, with a link to
        // them in the designs library.
        await expect(wizard.errorsLine(errorCount)).toBeVisible();
        await expect(wizard.reviewErrorsLink)
            .toHaveAttribute("href", "/teacher/designs?status=errors");
        await wizard.reviewErrorsLink.click();
        await expectRoute(page, "/designs", { status: "errors" });
    });

    test("the preview shows the chosen design, and Ver diseño opens it", async ({
        page, context, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "preview");
        const designId = await api.createDesign(teacherApi, completeDesign(title));

        const wizard = new TeacherLaunchWizard(page, t);
        await wizard.openChooseStep();
        await wizard.search(title);
        await wizard.designOption(title).check();

        await expect(wizard.previewTitle).toHaveText(title);
        await expect(wizard.preview).toContainText(t("launch_wizard_phases_other", { count: 2 }));
        await expect(wizard.preview).toContainText(t("design_no_case_associated"));
        await expect(wizard.previewPhases).toHaveCount(2);
        await expect(wizard.previewPhases.nth(0))
            .toContainText(t("launch_wizard_phase_label", { number: 1 }));
        await expect(wizard.previewPhases.nth(0))
            .toContainText(t("activity_bar_phase_mode_individual"));
        await expect(wizard.previewPhases.nth(0))
            .toContainText(t("launch_wizard_questions_one", { count: 1 }));
        await expect(wizard.previewPhases.nth(1))
            .toContainText(t("launch_wizard_phase_team_size", { size: 3 }));
        await expect(wizard.previewPhases.nth(1)).toContainText(t("launch_wizard_phase_chat"));
        await expect(page.getByText(t("launch_wizard_chosen"))).toBeVisible();
        await expect(wizard.nextButton).toBeEnabled();

        // "Ver diseño" opens the design's viewer in a new tab.
        await expect(wizard.viewDesignLink).toHaveAttribute("target", "_blank");
        const [viewer] = await Promise.all([
            context.waitForEvent("page"),
            wizard.viewDesignLink.click(),
        ]);
        await expect.poll(() => new URL(viewer.url()).pathname)
            .toBe(`/teacher/designs/${designId}`);
        await viewer.close();
    });

    test("a route to a design that cannot be launched stays on step 1 and says so", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const designId = await api.createDesign(teacherApi,
            designWithErrors(uniqueTitle(testInfo, "route errors")));

        const wizard = new TeacherLaunchWizard(page, t);
        await wizard.open(designId);
        await expect(wizard.routeDesignError).toBeVisible();
        await expect(wizard.designList).toBeVisible();
        await expect(wizard.descriptionField).toBeHidden();
        await expect(wizard.nextButton).toBeDisabled();
    });
});

test.describe("launch wizard step 2", () => {
    test("a route to a design opens step 2 with it, and offers earlier descriptions", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "step 2");
        const designId = await api.createDesign(teacherApi, completeDesign(title));
        // The teacher's latest activity, whose description comes first.
        const earlier = `${title} earlier description`;
        await makeActivity(teacherApi, { name: title, description: earlier, designId });

        const wizard = new TeacherLaunchWizard(page, t);
        await wizard.open(designId);
        await expect(wizard.descriptionField).toBeVisible();
        await expect(wizard.descriptionField).toBeFocused();
        await expect(wizard.chosenDesign(title)).toBeVisible();
        // No phase has a duration and no AI service: neither card.
        await expect(wizard.timeModeGroup).toBeHidden();
        await expect(wizard.aiServicesSwitch).toBeHidden();

        // The launch needs a description.
        await expect(wizard.launchButton).toBeDisabled();
        await expect(wizard.previousDescriptions.first()).toHaveText(earlier);
        await wizard.previousDescription(earlier).click();
        await expect(wizard.descriptionField).toHaveValue(earlier);
        await expect(wizard.launchButton).toBeEnabled();
        await wizard.descriptionField.fill("");
        await expect(wizard.launchButton).toBeDisabled();

        // "Cambiar diseño" goes back to step 1 with the design chosen.
        await wizard.changeDesignButton.click();
        await expect(wizard.designList).toBeVisible();
        await expect(wizard.designOption(title)).toBeChecked();
        await expect(wizard.previewTitle).toHaveText(title);
    });

    test("the time mode of a design with phase durations is sent with the launch", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "time");
        await api.createDesign(teacherApi, completeDesign(title, { minutes: 10 }));

        const wizard = new TeacherLaunchWizard(page, t);
        await wizard.openChooseStep();
        await wizard.chooseDesign(title);

        await expect(wizard.timeModeGroup).toBeVisible();
        await expect(wizard.timeModeGroup).toContainText(
            t("launch_wizard_time_phases_all", { minutes: 20, timed: 2, total: 2 }));
        await expect(wizard.timeModeOption("soft")).toBeChecked();
        await wizard.timeModeOption("hard").check();

        await wizard.launch(`${title} description`);
        const sessionId = await dashboardSessionId(page);
        const listed = await activityApi.listedActivity(teacherApi, sessionId);
        expect(listed.timeMode).toBe("hard");
        expect(listed.description).toBe(`${title} description`);
    });

    test("the AI services switch turns the design's services off for the activity", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "ai");
        await api.createDesign(teacherApi,
            completeDesign(title, { aiServiceId: "mock-ai-response-review" }));

        const wizard = new TeacherLaunchWizard(page, t);
        await wizard.openChooseStep();
        await wizard.chooseDesign(title);

        await expect(wizard.aiServicesSwitch).toBeChecked();
        await expect(wizard.aiServicesCard).toContainText(t("launch_wizard_ai_switch_on_help"));
        await expect(wizard.aiServicesCard)
            .toContainText(t("launch_wizard_phase_label", { number: 1 }));
        // The development mock service has no name of its own.
        await expect(wizard.aiServicesCard).toContainText(t("service_summary_unnamed_service"));
        await expect(wizard.aiServicesCard).toContainText(t("launch_wizard_ai_available"));

        await wizard.aiServicesSwitch.uncheck();
        await expect(wizard.aiServicesCard).toContainText(t("launch_wizard_ai_switch_off_help"));
        await expect(wizard.aiServicesCard).toContainText(t("launch_wizard_ai_off_note"));

        await wizard.launch(`${title} description`);
        const sessionId = await dashboardSessionId(page);
        const listed = await activityApi.listedActivity(teacherApi, sessionId);
        expect(listed.aiServicesEnabled).toBe(false);
    });

    test("a launch with the AI services on keeps them", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "ai on");
        await api.createDesign(teacherApi,
            completeDesign(title, { aiServiceId: "mock-ai-response-review" }));

        const wizard = new TeacherLaunchWizard(page, t);
        await wizard.openChooseStep();
        await wizard.chooseDesign(title);
        await expect(wizard.aiServicesSwitch).toBeChecked();

        await wizard.launch(`${title} description`);
        const sessionId = await dashboardSessionId(page);
        const listed = await activityApi.listedActivity(teacherApi, sessionId);
        expect(listed.aiServicesEnabled).toBe(true);
        expect(listed.timeMode).toBe("none");
    });
});

test.describe("launch failures", () => {
    // What the action bar says when a request of the launch fails, by the
    // request and its answer. The wizard stays on step 2, ready to retry.
    const failure = (stage, status, key, code = null) => ({
        stage, status, key, body: code ? { status: "err", code } : { status: "err" },
    });
    const failures = [
        failure("session", 403, "launch_wizard_error_not_allowed"),
        failure("session", 500, "launch_wizard_error_failed"),
        failure("activity", 500, "launch_wizard_error_failed"),
        failure("activity", 404, "launch_wizard_error_design_unavailable"),
        failure("activity", 409, "launch_wizard_error_design_incomplete", "DESIGN_INCOMPLETE"),
        failure("activity", 409, "launch_wizard_error_item_type_unavailable",
            "ITEM_TYPE_NOT_AVAILABLE"),
        failure("activity", 409, "launch_wizard_error_session_launched",
            "SESSION_ALREADY_LAUNCHED"),
    ];

    test("a failed launch says why, by request and answer, and stays on step 2", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "failures");
        const designId = await api.createDesign(teacherApi, completeDesign(title));

        const wizard = new TeacherLaunchWizard(page, t);
        await wizard.open(designId);
        await wizard.descriptionField.fill(`${title} description`);
        for (const { stage, status, body, key } of failures) {
            await test.step(`${stage} ${status} ${body.code ?? ""}`, async () => {
                await wizard.failLaunchAt(stage, status, body);
                await wizard.launchButton.click();
                await expect(wizard.launchError(key)).toBeVisible();
                await expect(wizard.launchButton).toBeEnabled();
                await wizard.expectWizardFor(designId);
            });
        }

        // Once the requests answer again, the same step launches.
        await wizard.launchButton.click();
        await dashboardSessionId(page);
    });
});
