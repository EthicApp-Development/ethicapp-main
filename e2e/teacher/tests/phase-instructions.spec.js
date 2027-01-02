// Phases without instructions (#1491), across the pages they cross: the
// design editor's checkbox "This phase has instructions", the launch wizard,
// which offers the design once the box is unchecked, and the dashboard's
// Design tab, which says the phase has none and whose "Edit" dialog turns
// them on again.
//
// The test makes its own design through the API, with a title unique to the
// run, the project and the test.
import { test, expect } from "../support/fixtures.js";
import * as activityApi from "../support/activity-api.js";
import * as api from "../support/design-api.js";
import { uniqueTitle } from "../support/activity-data.js";
import { TeacherDashboard } from "../support/dashboard.js";
import { TeacherDesigns } from "../support/designs.js";
import { TeacherLaunchWizard } from "../support/launch.js";

test("a phase without instructions completes the design, launches and is corrected", async ({
    page, t, teacherApi,
}, testInfo) => {
    const title = uniqueTitle(testInfo, "no instructions");
    // A phase whose question says everything, with no instructions written:
    // incomplete while the box is checked.
    const designId = await api.createDesign(teacherApi, api.designDocument(title, [
        api.individualPhase("", [api.semanticDifferentialItem("Should Ana report her friend?")]),
    ]));
    expect((await api.getDesign(teacherApi, designId)).complete).toBe(false);

    const designs = new TeacherDesigns(page, t);
    await designs.openEditor(designId);
    const phase = designs.phase(1);
    await phase.select();
    await expect(phase.hasInstructionsCheckbox).toBeChecked();
    await phase.hasInstructionsCheckbox.uncheck();
    await expect(phase.instructionsField).toBeHidden();
    await designs.saveChanges();

    const stored = await api.getDesign(teacherApi, designId);
    expect(stored.design.phases[0].hasInstructions).toBe(false);
    expect(stored.complete).toBe(true);

    const wizard = new TeacherLaunchWizard(page, t);
    await wizard.openChooseStep();
    await wizard.chooseDesign(title);
    await wizard.launch(`${title} description`);
    await expect(page).toHaveURL(/\/teacher\/activities\/\d+$/);
    const sessionId = Number(new URL(page.url()).pathname.match(/(\d+)$/)[1]);

    const dashboard = new TeacherDashboard(page, t);
    await page.getByRole("tab", { name: t("activity_design_tab_title"), exact: true }).click();
    const designTab = page.getByRole("region", { name: t("activity_design_tab_title"), exact: true });
    await expect(designTab.getByText(t("design_editor_phase_without_instructions"))).toBeVisible();

    // "Edit" turns the instructions on, with a text.
    await designTab.getByRole("button", {
        name: t("corrections_edit_instructions_label", { number: 1 }),
    }).click();
    const dialog = page.getByRole("dialog", {
        name: t("corrections_instructions_dialog_title", { number: 1 }),
    });
    const checkbox = dialog.getByRole("checkbox", { name: t("phase_has_instructions_label") });
    await expect(checkbox).not.toBeChecked();
    await checkbox.check();
    await dialog.getByRole("textbox", { name: t("phase_instructions_title"), exact: true })
        .fill("Read the case first.");
    await dialog.getByRole("button", { name: t("corrections_save") }).click();
    await expect(dialog).toBeHidden();

    await expect(designTab.getByText("Read the case first.")).toBeVisible();
    await expect(designTab.getByText(t("design_editor_phase_without_instructions"))).toHaveCount(0);
    const { descriptor } = await activityApi.activityDescriptor(teacherApi, sessionId);
    expect(descriptor.design.phases[0].hasInstructions).toBeUndefined();
    expect(descriptor.design.phases[0].instructions).toBe("Read the case first.");
    await expect(dashboard.bar).toBeVisible();
});
