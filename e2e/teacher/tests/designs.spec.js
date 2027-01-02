// Characterization tests of the designs area: the library, creating a
// design, the viewer and the editor (epic #966, #1562, #1561). The steps
// follow how the editor works: one phase and one question shown at a time,
// saving as the teacher types, a type picker for new questions, a dialog
// before deleting a phase.
//
// Each test makes its own designs and cases through the API, with titles
// unique to the run and the project, and finds them by title: it does not
// depend on what else the stack holds, and what it leaves does not disturb
// the other specs.
import { test, expect } from "../support/fixtures.js";
import * as activityApi from "../support/activity-api.js";
import * as api from "../support/design-api.js";
import { TeacherDesigns, retype } from "../support/designs.js";
import { expectRoute } from "../support/app-routes.js";

// A title unique to this run, project and test.
function uniqueTitle(testInfo, label) {
    return `E2E ${label} ${testInfo.project.name} ${Date.now().toString(36)}`;
}

// A complete two-phase design: an individual phase, then a team phase, each
// with one question.
function completeDesign(title) {
    return api.designDocument(title, [
        api.individualPhase("Answer on your own.", [
            api.semanticDifferentialItem("First phase question"),
        ]),
        api.teamPhase("Discuss with your group.", [
            api.semanticDifferentialItem("Second phase question"),
        ]),
    ]);
}

// The teacher's newest design whose `field` is `sourceId`, once the server
// has it: the copy an action in the browser just made.
async function newestCopy(teacherApi, field, sourceId) {
    const find = async () => (await api.listDesigns(teacherApi))
        .filter(design => design.userOwned === true && design[field] === sourceId)
        .sort((left, right) => right.id - left.id)[0] ?? null;
    await expect.poll(find).not.toBeNull();
    return find();
}

function newestCopyOf(teacherApi, sourceId) {
    return newestCopy(teacherApi, "originalDesignId", sourceId);
}

function importedCopyOf(teacherApi, sourceId) {
    return newestCopy(teacherApi, "importedFromDesignId", sourceId);
}

test.describe("designs library", () => {
    test("its tabs count the teacher's, the shared and the archived designs", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "tabs");
        const archivedTitle = uniqueTitle(testInfo, "tabs archived");
        await api.createDesign(teacherApi, completeDesign(title));
        const archivedId = await api.createDesign(teacherApi, completeDesign(archivedTitle));
        await api.setDesignArchived(teacherApi, archivedId, true);

        // What each tab lists, by the API's account.
        const listed = await api.listDesigns(teacherApi);
        const own = listed.filter(design => design.userOwned === true);
        const sharedByOthers = listed.filter(design => design.userOwned === false
            && design.visibility === "public" && design.complete === true && !design.archived);
        const counts = {
            designs_tab_mine:     own.filter(design => !design.archived).length,
            designs_tab_shared:   sharedByOthers.length,
            designs_tab_archived: own.filter(design => design.archived).length,
        };

        const designs = new TeacherDesigns(page, t);
        await designs.openLibrary();
        for (const [key, count] of Object.entries(counts)) {
            await designs.expectTabCount(key, count);
        }
        await expect(designs.tab("designs_tab_mine")).toHaveAttribute("aria-current", "page");
        await expect(designs.rowLink(title)).toBeVisible();
        await expect(designs.rowLink(archivedTitle)).toBeHidden();

        // Each tab lives in the URL.
        await designs.selectTab("designs_tab_shared");
        await designs.expectLibraryQuery({ tab: "shared" });
        await expect(page.getByText(t("designs_shared_banner_copy"), { exact: true }))
            .toBeVisible();

        await designs.selectTab("designs_tab_archived");
        await designs.expectLibraryQuery({ tab: "archived" });
        await expect(designs.rowLink(archivedTitle)).toBeVisible();
        await expect(designs.rowAction(archivedTitle, "designs_action_restore")).toBeVisible();
        await expect(designs.rowLink(title)).toBeHidden();

        await designs.selectTab("designs_tab_mine");
        await designs.expectLibraryQuery({});
        await expect(designs.rowLink(title)).toBeVisible();
    });

    test("the search and status chips live in the URL and survive opening a design", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const stamp = uniqueTitle(testInfo, "filters");
        const readyTitle = `${stamp} ready`;
        const errorsTitle = `${stamp} errors`;
        await api.createDesign(teacherApi, completeDesign(readyTitle));
        // A phase without instructions leaves the design incomplete.
        await api.createDesign(teacherApi, api.designDocument(errorsTitle, [
            api.individualPhase("", [api.semanticDifferentialItem("A question")]),
        ]));

        const designs = new TeacherDesigns(page, t);
        await designs.openLibrary();
        await designs.searchBox.fill(stamp);
        await designs.expectLibraryQuery({ q: stamp });
        await expect(designs.rowLink(readyTitle)).toBeVisible();
        await expect(designs.rowLink(errorsTitle)).toBeVisible();
        await expect(designs.row(readyTitle)).toContainText(t("designs_status_ready"));
        await expect(designs.row(errorsTitle)).toContainText(t("designs_status_errors"));

        await designs.statusChip("designs_filter_errors").click();
        await designs.expectLibraryQuery({ q: stamp, status: "errors" });
        await expect(designs.statusChip("designs_filter_errors"))
            .toHaveAttribute("aria-pressed", "true");
        await expect(designs.rowLink(errorsTitle)).toBeVisible();
        await expect(designs.rowLink(readyTitle)).toBeHidden();

        // Opening a design and coming back restores the search and the chip.
        await designs.rowLink(errorsTitle).click();
        await expect(designs.viewerHeading).toBeVisible();
        await designs.expectViewerTitle(errorsTitle);
        await page.goBack();
        await designs.expectLibraryQuery({ q: stamp, status: "errors" });
        await expect(designs.searchBox).toHaveValue(stamp);
        await expect(designs.statusChip("designs_filter_errors"))
            .toHaveAttribute("aria-pressed", "true");
        await expect(designs.rowLink(errorsTitle)).toBeVisible();
        await expect(designs.rowLink(readyTitle)).toBeHidden();

        // A URL with both opens the list filtered.
        await designs.openLibrary({ q: stamp, status: "ready" });
        await expect(designs.searchBox).toHaveValue(stamp);
        await expect(designs.statusChip("designs_filter_ready"))
            .toHaveAttribute("aria-pressed", "true");
        await expect(designs.rowLink(readyTitle)).toBeVisible();
        await expect(designs.rowLink(errorsTitle)).toBeHidden();
    });

    test("the share switch shares a design without a case, and stops sharing it", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "share");
        const designId = await api.createDesign(teacherApi, completeDesign(title));

        const designs = new TeacherDesigns(page, t);
        await designs.openLibrary({ q: title });
        const shareSwitch = designs.shareSwitch(title);
        await expect(shareSwitch).not.toBeChecked();

        await shareSwitch.click();
        await expect(shareSwitch).toBeChecked();
        await expect.poll(async () => (await api.getDesign(teacherApi, designId)).visibility)
            .toBe("public");

        await shareSwitch.click();
        await expect(shareSwitch).not.toBeChecked();
        await expect.poll(async () => (await api.getDesign(teacherApi, designId)).visibility)
            .toBe("private");
    });

    test("sharing a design whose case is private asks to publish the case first", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "share private case");
        const caseId = await api.createCase(teacherApi, uniqueTitle(testInfo, "private case"));
        const designId = await api.createDesign(teacherApi, completeDesign(title), { caseId });

        const designs = new TeacherDesigns(page, t);
        await designs.openLibrary({ q: title });
        const shareSwitch = designs.shareSwitch(title);
        const dialog = designs.casePublicationDialog;

        // Cancelling leaves the design and its case private.
        await shareSwitch.click();
        await expect(dialog).toBeVisible();
        await designs.cancelCasePublication();
        await expect(dialog).toBeHidden();
        await expect(shareSwitch).not.toBeChecked();
        expect((await api.getDesign(teacherApi, designId)).visibility).toBe("private");
        expect((await api.getCase(teacherApi, caseId)).visibility).toBe("private");

        // Making the case public in the dialog shares both.
        await shareSwitch.click();
        await expect(dialog).toBeVisible();
        await designs.publishCaseAndShare();
        await expect(dialog).toBeHidden();
        await expect(shareSwitch).toBeChecked();
        await expect.poll(async () => (await api.getDesign(teacherApi, designId)).visibility)
            .toBe("public");
        expect((await api.getCase(teacherApi, caseId)).visibility).toBe("public");

        // Stop sharing the design, so the other specs' lists stay as they were.
        await shareSwitch.click();
        await expect(shareSwitch).not.toBeChecked();
    });

    test("duplicating a design names the copy, whose notice offers to edit it", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "duplicate");
        const designId = await api.createDesign(teacherApi, completeDesign(title));

        const designs = new TeacherDesigns(page, t);
        await designs.openLibrary({ q: title });
        await designs.runRowMenuAction(title, "designs_action_duplicate");

        const copy = await newestCopyOf(teacherApi, designId);
        const copyTitle = copy.design.title;
        expect(copyTitle).not.toBe(title);
        expect(copy.visibility).toBe("private");
        const message = t("designs_notice_duplicated", { title: copyTitle });
        await expect(designs.notice(message)).toContainText(message);

        await designs.noticeAction(message, "designs_notice_edit_copy").click();
        await designs.expectEditorOf(copy.id);
        await expect(designs.titleField).toHaveValue(copyTitle);
    });

    test("importing a design another teacher shares makes a private copy", async ({
        page, t, teacherApi,
    }, testInfo) => {
        // The development seed has one teacher, so the library is shown a
        // public design of this teacher's as another teacher's: the page
        // lists, imports and marks it as it would one shared by someone
        // else, and the import is the server's (POST /designs/:id/duplicate).
        const title = uniqueTitle(testInfo, "import");
        const author = "E2E Another Teacher";
        const sharedId = await api.createDesign(teacherApi, completeDesign(title));
        await api.toggleDesignShared(teacherApi, sharedId);
        const shared = await api.getDesign(teacherApi, sharedId);
        expect(shared.visibility).toBe("public");

        const designs = new TeacherDesigns(page, t);
        await designs.showAsSharedByAnotherTeacher(sharedId, author);
        try {
            await designs.openLibrary({ tab: "shared" });
            await designs.sharedSearchBox.fill(title);
            await expect(designs.row(title)).toContainText(author);
            await expect(designs.row(title)).toContainText(shared.licenseCode);
            await designs.importButton(title).click();

            const copy = await importedCopyOf(teacherApi, sharedId);
            expect(copy.visibility).toBe("private");
            const message = t("designs_notice_imported", { title: copy.design.title });
            await expect(designs.notice(message)).toContainText(message);
            await expect(designs.noticeAction(message, "designs_notice_edit_copy")).toBeVisible();
            await expect(designs.row(title)).toContainText(t("designs_imported"));
            await expect(designs.viewCopyLink(title)).toBeVisible();

            await designs.noticeAction(message, "designs_show_in_mine").click();
            await designs.expectLibraryQuery({});
            await designs.searchBox.fill(copy.design.title);
            await expect(designs.rowLink(copy.design.title)).toBeVisible();
        } finally {
            // Stop sharing it, so the other specs' lists stay as they were.
            await api.toggleDesignShared(teacherApi, sharedId);
        }
    });

    test("archiving moves a design to Archived, with undo, and restoring returns it", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "archive");
        const designId = await api.createDesign(teacherApi, completeDesign(title));
        const archivedNotice = t("designs_notice_archived", { title });

        const designs = new TeacherDesigns(page, t);
        await designs.openLibrary({ q: title });
        await designs.runRowMenuAction(title, "designs_action_archive");
        await expect(designs.notice(archivedNotice)).toContainText(archivedNotice);
        await expect(designs.rowLink(title)).toBeHidden();
        await expect.poll(async () => (await api.getDesign(teacherApi, designId)).archived)
            .toBe(true);

        // "Undo" restores it at once.
        await designs.noticeAction(archivedNotice, "designs_notice_undo").click();
        await expect(designs.rowLink(title)).toBeVisible();
        await expect.poll(async () => (await api.getDesign(teacherApi, designId)).archived)
            .toBe(false);

        await designs.runRowMenuAction(title, "designs_action_archive");
        await expect(designs.notice(archivedNotice)).toContainText(archivedNotice);
        await designs.selectTab("designs_tab_archived");
        await designs.rowAction(title, "designs_action_restore").click();
        const restoredNotice = t("designs_notice_restored", { title });
        await expect(designs.notice(restoredNotice)).toContainText(restoredNotice);
        await expect(designs.rowLink(title)).toBeHidden();
        await expect.poll(async () => (await api.getDesign(teacherApi, designId)).archived)
            .toBe(false);
    });

    test("deleting asks first, can archive instead, and deletes for good", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "delete");
        const designId = await api.createDesign(teacherApi, completeDesign(title));

        const designs = new TeacherDesigns(page, t);
        await designs.openLibrary({ q: title });
        const dialog = designs.deleteDialog(title);
        const archiveInstead = dialog.getByRole("button", {
            name: t("designs_delete_dialog_archive"), exact: true,
        });
        const confirmDelete = dialog.getByRole("button", {
            name: t("designs_delete_dialog_confirm"), exact: true,
        });

        // Cancel keeps it.
        await designs.runRowMenuAction(title, "designs_action_delete");
        await expect(dialog).toBeVisible();
        await expect(dialog).toContainText(t("designs_delete_dialog_body"));
        await expect(dialog.getByRole("button", { name: t("cancel"), exact: true }).last())
            .toBeFocused();
        await dialog.getByRole("button", { name: t("cancel"), exact: true }).last().click();
        await expect(dialog).toBeHidden();
        await expect(designs.rowLink(title)).toBeVisible();
        expect(await api.getDesign(teacherApi, designId)).toMatchObject({ archived: false });

        // "Archive instead" archives it.
        await designs.runRowMenuAction(title, "designs_action_delete");
        await archiveInstead.click();
        await expect(dialog).toBeHidden();
        const archivedNotice = t("designs_notice_archived", { title });
        await expect(designs.notice(archivedNotice)).toContainText(archivedNotice);
        await expect.poll(async () => (await api.getDesign(teacherApi, designId)).archived)
            .toBe(true);

        // An archived design's dialog does not offer to archive; deleting
        // removes it.
        await designs.selectTab("designs_tab_archived");
        await designs.runRowMenuAction(title, "designs_action_delete");
        await expect(dialog).toBeVisible();
        await expect(archiveInstead).toBeHidden();
        await confirmDelete.click();
        const deletedNotice = t("designs_notice_deleted", { title });
        await expect(designs.notice(deletedNotice)).toContainText(deletedNotice);
        await expect(designs.rowLink(title)).toBeHidden();
        await expect.poll(() => api.getDesign(teacherApi, designId)).toBeNull();
    });

    test("a design an activity uses shows it, and cannot be deleted", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "in use");
        const designId = await api.createDesign(teacherApi, completeDesign(title));
        await activityApi.launchActivity(teacherApi, {
            designId, name: title, description: testInfo.project.name,
        });

        const designs = new TeacherDesigns(page, t);
        await designs.openLibrary({ q: title });
        await expect(designs.row(title))
            .toContainText(t("designs_status_in_use_one", { count: 1 }));
        await expect(designs.rowAction(title, "designs_action_edit")).toBeVisible();

        const deleteEntry = await designs.openRowMenu(title, "designs_action_delete");
        await expect(deleteEntry).toHaveAttribute("aria-disabled", "true");
        await expect(deleteEntry).toContainText(t("designs_delete_in_use_one", { count: 1 }));
        // Choosing it anyway does nothing.
        await deleteEntry.click({ force: true });
        await expect(designs.deleteDialog(title)).toBeHidden();
        expect(await api.getDesign(teacherApi, designId)).toMatchObject({ inUse: true });
    });
});

test.describe("creating a design", () => {
    // Records the POST /designs the page sends.
    function watchCreations(page) {
        const creations = [];
        page.on("request", request => {
            if (request.method() === "POST" && new URL(request.url()).pathname === "/designs") {
                creations.push(request);
            }
        });
        return creations;
    }

    test("a link preselects its case, a title is required, and creating opens the editor", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const caseTitle = uniqueTitle(testInfo, "create case");
        const caseId = await api.createCase(teacherApi, caseTitle);
        const title = uniqueTitle(testInfo, "create");

        const designs = new TeacherDesigns(page, t);
        await designs.openNewDesign({ caseId });
        await expect(designs.selectedCase(caseTitle)).toBeVisible();
        await expect(designs.casePreview).toHaveAccessibleName(
            `${t("design_create_case_from_view")} ${caseTitle}`);
        await expectRoute(page, "/designs/new", { caseId: null });
        // With the case settled, the title is the field left to fill in.
        await expect(designs.titleField).toBeFocused();

        const creations = watchCreations(page);
        await designs.submitNewDesign();
        await expect(designs.createProblems).toBeFocused();
        await expect(designs.titleRequiredError).toBeVisible();
        expect(creations).toHaveLength(0);

        await designs.titleField.fill(title);
        await designs.submitNewDesign();
        const designId = await designs.expectEditorOfNewDesign();
        await expect(designs.titleField).toHaveValue(title);
        await expect(designs.selectedCase(caseTitle)).toBeVisible();

        const stored = await api.getDesign(teacherApi, designId);
        expect(stored).toMatchObject({ caseId, visibility: "private", archived: false });
        expect(stored.design.title).toBe(title);
        expect(stored.design.phases).toHaveLength(1);
    });

    test("a design can be created without a case", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "create without case");

        const designs = new TeacherDesigns(page, t);
        await designs.openNewDesign();
        await expect(designs.caseSearchField).toBeVisible();
        await expect(designs.casePreview).toHaveCount(0);
        await designs.titleField.fill(title);
        await designs.submitNewDesign();
        const designId = await designs.expectEditorOfNewDesign();

        const stored = await api.getDesign(teacherApi, designId);
        expect(stored.caseId).toBeNull();
        expect(stored.design.title).toBe(title);
    });

    test("the language follows the chosen case until the teacher picks one", async ({
        page, t, teacherApi, appLocale,
    }, testInfo) => {
        const caseTitle = uniqueTitle(testInfo, "english case");
        const caseId = await api.createCase(teacherApi, caseTitle, { languageCode: "en_US" });
        const title = uniqueTitle(testInfo, "create in english");

        const designs = new TeacherDesigns(page, t);
        // openNewDesign waits for the language to settle: read before the
        // languages list loads, the field could hold a value the page then
        // replaced (#1654). The suite's profile answer is the project's locale.
        await designs.openNewDesign();
        const profileLanguage = await designs.languageField.inputValue();
        expect(profileLanguage).toBe(appLocale);
        await designs.chooseCase(caseTitle, caseTitle);
        await expect(designs.languageField).toHaveValue("en_US");
        await expect(page.getByText(t("design_create_language_from_case"), { exact: true }))
            .toBeVisible();

        // Removing the case returns to the profile's language.
        await designs.casePreview.getByRole("button", { name: t("remove"), exact: true }).click();
        await expect(designs.languageField).toHaveValue(profileLanguage);

        await designs.chooseCase(caseTitle, caseTitle);
        await expect(designs.languageField).toHaveValue("en_US");
        await designs.titleField.fill(title);
        await designs.submitNewDesign();
        const designId = await designs.expectEditorOfNewDesign();

        expect(await api.getDesign(teacherApi, designId))
            .toMatchObject({ caseId, languageCode: "en_US" });
    });

    test("Back from the editor returns to the library, and creates no second design", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "create then back");

        const designs = new TeacherDesigns(page, t);
        await designs.openLibrary();
        await page.getByRole("link", { name: t("designs_new") }).click();
        await expect(designs.titleField).toBeVisible();
        const creations = watchCreations(page);
        await designs.titleField.fill(title);
        await designs.submitNewDesign();
        await designs.expectEditorOfNewDesign();

        await page.goBack();
        await designs.expectLibraryLoaded();
        await expectRoute(page, "/designs");
        expect(creations).toHaveLength(1);
        expect(await api.designsTitled(teacherApi, title)).toHaveLength(1);
    });

    test("leaving with something typed asks first", async ({ page, t }, testInfo) => {
        const designs = new TeacherDesigns(page, t);
        await designs.openLibrary();
        await page.getByRole("link", { name: t("designs_new") }).click();
        await designs.titleField.fill(uniqueTitle(testInfo, "left behind"));

        await page.getByRole("button", { name: t("cancel"), exact: true }).first().click();
        const dialog = page.getByRole("dialog", { name: t("design_editor_saving_leave_title") });
        await expect(dialog).toContainText(t("design_create_leave_body"));
        await dialog.getByRole("button", { name: t("design_editor_saving_leave_stay") }).click();
        await expectRoute(page, "/designs/new");

        await page.getByRole("button", { name: t("cancel"), exact: true }).first().click();
        await dialog.getByRole("button", { name: t("design_editor_saving_leave_confirm") }).click();
        await designs.expectLibraryLoaded();
    });
});

test.describe("design viewer", () => {
    test("shows phases, questions and AI services, and links to launch and edit", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "viewer");
        const designId = await api.createDesign(teacherApi, api.designDocument(title, [
            api.withAiService(api.individualPhase("Read the case and answer alone.", [
                api.semanticDifferentialItem("Would you tell the truth?", {
                    left: "Always", right: "Never",
                }),
            ]), "mock-ai-response-review"),
            api.teamPhase("Agree with your group.", [
                api.semanticDifferentialItem("Would your group tell the truth?", {
                    left: "Surely", right: "Hardly",
                }),
            ]),
        ]));

        const designs = new TeacherDesigns(page, t);
        await designs.openDesign(designId);
        await designs.expectViewerTitle(title);
        // The share switch's visible label, which starts its accessible name (#1638).
        await expect(page.locator("label").filter({ hasText: t("designs_share_switch_label") }))
            .toBeVisible();
        await expect(designs.shareSwitch(title)).toBeVisible();

        const first = designs.phase(1);
        await expect(first.region).toContainText("Read the case and answer alone.");
        await expect(first.questionRow("Would you tell the truth?")).toContainText("Always");
        await expect(first.questionRow("Would you tell the truth?")).toContainText("Never");
        await expect(first.aiServicesHeading).toBeVisible();
        // The development mock service has no name of its own.
        await expect(first.region).toContainText(t("service_summary_unnamed_service"));

        const second = designs.phase(2);
        await expect(second.region).toContainText("Agree with your group.");
        await expect(second.questionRow("Would your group tell the truth?"))
            .toContainText("Surely");
        await expect(second.aiServicesHeading).toBeHidden();
        await expect(designs.phase(3).region).toHaveCount(0);

        await designs.launchButton.click();
        await designs.expectLaunchWizardFor(designId);
        await page.goBack();
        await designs.expectViewerOf(designId);
        await designs.editButton.click();
        await designs.expectEditorOf(designId);
    });
});

test.describe("design editor", () => {
    test("saves edits to the title, instructions, a question and its poles", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "edit");
        const designId = await api.createDesign(teacherApi, completeDesign(title));
        const edited = {
            title:        `${title} edited`,
            instructions: "Read the case twice, then answer.",
            question:     "Should Ana report her friend?",
            left:         "Report",
            right:        "Stay silent",
        };

        const designs = new TeacherDesigns(page, t);
        await designs.openEditor(designId);
        // A design no activity uses can change its case and language.
        await expect(designs.languageSelect).toBeEnabled();
        await expect(designs.caseSearchField).toBeVisible();
        await expect(designs.columnsLockedNote).toBeHidden();

        const phase = designs.phase(1);
        const question = phase.question(1);
        await designs.titleField.fill(edited.title);
        await phase.select();
        await retype(phase.instructionsField, edited.instructions);
        await question.expectOpen();
        await retype(question.textField, edited.question);
        await question.leftPoleField.fill(edited.left);
        await question.rightPoleField.fill(edited.right);
        await designs.saveChanges();

        const stored = await api.getDesign(teacherApi, designId);
        expect(stored.design.title).toBe(edited.title);
        expect(stored.design.phases[0].instructions).toBe(edited.instructions);
        expect(stored.design.phases[0].items[0].definition).toMatchObject({
            q_text: edited.question, l_pole: edited.left, r_pole: edited.right,
        });
        // The second phase is as it was.
        expect(stored.design.phases[1].instructions).toBe("Discuss with your group.");

        await page.reload();
        await designs.expectEditorLoaded();
        await expect(designs.titleField).toHaveValue(edited.title);
        await phase.select();
        await expect(phase.instructionsField).toHaveText(edited.instructions);
        await question.expectOpen();
        await expect(question.textField).toHaveText(edited.question);
        await expect(question.leftPoleField).toHaveValue(edited.left);
        await expect(question.rightPoleField).toHaveValue(edited.right);
    });

    test("adds, duplicates and moves phases", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "phases");
        const document = completeDesign(title);
        const [phaseA, phaseB] = document.phases;
        const designId = await api.createDesign(teacherApi, document);

        const designs = new TeacherDesigns(page, t);
        await designs.openEditor(designId);
        await expect(designs.phaseRegions).toHaveCount(2);

        // A, B → A, A', B: the copy comes right after its phase.
        await designs.phase(1).duplicate();
        await expect(designs.phaseRegions).toHaveCount(3);
        await designs.phase(2).select();
        await expect(designs.phase(2).instructionsField).toHaveText(phaseA.instructions);
        // A, A', B → A, B, A'
        await designs.phase(3).moveUp();
        await designs.phase(2).select();
        await expect(designs.phase(2).instructionsField).toHaveText(phaseB.instructions);
        // A, B, A' → B, A, A'
        await designs.phase(1).moveDown();
        await designs.phase(1).select();
        await expect(designs.phase(1).instructionsField).toHaveText(phaseB.instructions);
        // B, A, A' → B, A, A', new: a new phase comes last, without instructions.
        await designs.addPhaseButton.click();
        await expect(designs.phaseRegions).toHaveCount(4);
        await designs.phase(4).select();
        await expect(designs.phase(4).instructionsField).toHaveText("");
        await designs.saveChanges();

        const { phases } = (await api.getDesign(teacherApi, designId)).design;
        expect(phases.map(phase => phase.instructions))
            .toEqual([phaseB.instructions, phaseA.instructions, phaseA.instructions, ""]);
        expect(phases[0].key).toBe(phaseB.key);
        expect(phases[1].key).toBe(phaseA.key);
        // The copy has its own keys, for the phase and for its questions.
        expect(phases[2].key).not.toBe(phaseA.key);
        expect(phases[2].items[0].definition.q_text).toBe("First phase question");
        expect(phases[2].items[0].key).not.toBe(phaseA.items[0].key);

        await page.reload();
        await designs.expectEditorLoaded();
        await expect(designs.phaseRegions).toHaveCount(4);
        await designs.phase(1).select();
        await expect(designs.phase(1).instructionsField).toHaveText(phaseB.instructions);
        await designs.phase(3).select();
        await expect(designs.phase(3).instructionsField).toHaveText(phaseA.instructions);
    });

    test("deletes a phase once the teacher confirms", async ({
        page, t, teacherApi,
    }, testInfo) => {
        // The editor asks in a dialog, which says what goes with the
        // phase.
        const title = uniqueTitle(testInfo, "delete phase");
        const document = completeDesign(title);
        const [phaseA, phaseB] = document.phases;
        const designId = await api.createDesign(teacherApi, document);

        const designs = new TeacherDesigns(page, t);
        await designs.openEditor(designId);
        await designs.phase(1).delete();
        await expect(designs.phaseRegions).toHaveCount(1);
        await designs.phase(1).select();
        await expect(designs.phase(1).instructionsField).toHaveText(phaseB.instructions);
        await designs.saveChanges();

        const { phases } = (await api.getDesign(teacherApi, designId)).design;
        expect(phases.map(phase => phase.key)).toEqual([phaseB.key]);
        expect(phases.map(phase => phase.key)).not.toContain(phaseA.key);
    });

    test("adds, duplicates, moves and deletes questions, up to the phase's limit", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "questions");
        const document = api.designDocument(title, [
            api.individualPhase("Answer on your own.", [
                api.semanticDifferentialItem("Question one"),
                api.semanticDifferentialItem("Question two"),
            ]),
        ]);
        const [one, two] = document.phases[0].items;
        const designId = await api.createDesign(teacherApi, document);

        const designs = new TeacherDesigns(page, t);
        await designs.openEditor(designId);
        const phase = designs.phase(1);
        await phase.select();
        await expect(phase.questionCards).toHaveCount(2);

        // 1, 2 → 1, 1', 2: the copy comes right after its question.
        await phase.question(1).duplicate();
        await expect(phase.questionCards).toHaveCount(3);
        // The copy's card opens, as every card does (#1639).
        await phase.question(2).expectOpen();
        await expect(phase.question(2).textField).toHaveText("Question one");
        // A phase holds at most three semantic differential questions. The
        // React picker offers other types too, so "Agregar pregunta" stays
        // enabled and its semantic differential option is disabled.
        await phase.openQuestionTypes();
        await expect(phase.semanticDifferentialOption).toHaveAttribute("aria-disabled", "true");
        await phase.closeQuestionTypes();
        await expect(phase.region).toContainText(
            t("design_item_limit_semantic_differential", { limit: 3 }));
        // 1, 1', 2 → 1, 2, 1'
        await phase.question(3).moveUp();
        await expect(phase.question(2).textField).toHaveText("Question two");
        // 1, 2, 1' → 2, 1'
        await phase.question(1).delete();
        await expect(phase.questionCards).toHaveCount(2);
        // 2, 1' → 2, 1', new: a new question, chosen in the type picker,
        // comes last, empty.
        await phase.addQuestion();
        await expect(phase.questionCards).toHaveCount(3);
        await phase.question(3).expectOpen();
        await expect(phase.question(3).textField).toHaveText("");
        await designs.saveChanges();

        const { items } = (await api.getDesign(teacherApi, designId)).design.phases[0];
        expect(items.map(item => item.definition.q_text))
            .toEqual(["Question two", "Question one", ""]);
        expect(items[0].key).toBe(two.key);
        expect(items[1].key).not.toBe(one.key);
        expect(items.map(item => item.key)).not.toContain(one.key);

        await page.reload();
        await designs.expectEditorLoaded();
        await phase.select();
        await expect(phase.questionCards).toHaveCount(3);
        await expect(phase.question(1).textField).toHaveText("Question two");
        await expect(phase.question(2).textField).toHaveText("Question one");
    });

    test("opens every question card, folds one keeping its text, and selects by focus", async ({
        page, t, teacherApi,
    }, testInfo) => {
        // #1639: a card's open state is its own; the selection, which the
        // inspector follows, comes from a click or the focus in a card, or
        // from the outline.
        const title = uniqueTitle(testInfo, "cards");
        const document = api.designDocument(title, [
            api.individualPhase("Answer on your own.", [
                api.semanticDifferentialItem("Question one"),
                api.semanticDifferentialItem("Question two"),
                api.semanticDifferentialItem("Question three"),
            ]),
        ]);
        const [one, two, three] = document.phases[0].items;
        const designId = await api.createDesign(teacherApi, document);
        const edited = "Question two, edited";

        const designs = new TeacherDesigns(page, t);
        await designs.openEditor(designId);
        const phase = designs.phase(1);
        await phase.select();
        const [first, second, third] = [1, 2, 3].map(number => phase.question(number));
        const texts = ["Question one", "Question two", "Question three"];
        for (const [index, question] of [first, second, third].entries()) {
            await question.expectOpen();
            await expect(question.textField).toHaveText(texts[index]);
        }

        // The focus in a card selects its question.
        await second.leftPoleField.click();
        await expect(designs.questionTab(second.code)).toHaveAttribute("aria-selected", "true");
        await retype(second.textField, edited);

        // Folding keeps the text and the selection.
        await second.fold();
        await expect(second.textField).toBeHidden();
        await expect(second.toggle).toContainText(edited);
        await expect(designs.questionTab(second.code)).toHaveAttribute("aria-selected", "true");
        await second.open();
        await expect(second.textField).toHaveText(edited);

        // The outline selects a question and opens its folded card.
        await first.fold();
        await first.outlineRow.click();
        await first.expectOpen();
        await expect(designs.questionTab(first.code)).toHaveAttribute("aria-selected", "true");

        // Open cards drag by their handle: 1, 2, 3 → 2, 1, 3.
        await second.dragBefore(first);
        await expect(first.textField).toHaveText(edited);
        await expect(second.textField).toHaveText("Question one");
        await designs.saveChanges();

        const { items } = (await api.getDesign(teacherApi, designId)).design.phases[0];
        expect(items.map(item => item.key)).toEqual([two.key, one.key, three.key]);
        expect(items[0].definition.q_text).toBe(edited);

        // A reload opens every card again.
        await page.reload();
        await designs.expectEditorLoaded();
        await phase.select();
        for (const question of [first, second, third]) {
            await question.expectOpen();
        }
    });

    test("the case and the language cannot change once an activity uses the design", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "locked");
        const caseTitle = uniqueTitle(testInfo, "locked case");
        const caseId = await api.createCase(teacherApi, caseTitle);
        const designId = await api.createDesign(teacherApi, completeDesign(title), { caseId });
        await activityApi.launchActivity(teacherApi, {
            designId, name: title, description: testInfo.project.name,
        });

        const designs = new TeacherDesigns(page, t);
        await designs.openEditor(designId);
        await expect(designs.columnsLockedNote).toBeVisible();
        await expect(designs.languageSelect).toBeDisabled();
        await expect(designs.caseSearchField).toBeHidden();
        await expect(designs.selectedCase(caseTitle)).toBeVisible();

        // The rest of the design can still be edited and saved.
        await designs.titleField.fill(`${title} edited`);
        await designs.saveChanges();
        const stored = await api.getDesign(teacherApi, designId);
        expect(stored).toMatchObject({ caseId, inUse: true });
        expect(stored.design.title).toBe(`${title} edited`);
    });

    test("refuses a save when the design was saved elsewhere since it was opened", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "conflict");
        const designId = await api.createDesign(teacherApi, completeDesign(title));

        const designs = new TeacherDesigns(page, t);
        await designs.openEditor(designId);

        // Another tab saves the design with its then-current revision.
        const loaded = await api.getDesign(teacherApi, designId);
        const elsewhere = `${title} saved elsewhere`;
        await api.saveDesign(teacherApi, designId, { ...loaded.design, title: elsewhere }, {
            expectedContentRevision: loaded.contentRevision,
        });

        await designs.titleField.fill(`${title} edited here`);
        const response = await designs.attemptSave();
        expect(response.status()).toBe(409);
        expect((await response.json()).code).toBe("DESIGN_CHANGED");
        await expect(designs.designChangedAlert).toBeVisible();
        await expect(designs.saveRefusedMessage("save_design_changed")).toBeVisible();
        expect((await api.getDesign(teacherApi, designId)).design.title).toBe(elsewhere);

        // Reloading shows the stored design, and discards the change. The
        // reloaded editor shows its first phase, as when it opens.
        await designs.reloadStoredDesignButton.click();
        await expect(designs.designChangedAlert).toBeHidden();
        await designs.showDesignData();
        await expect(designs.titleField).toHaveValue(elsewhere);
    });
});
