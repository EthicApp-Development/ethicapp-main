// Characterization tests of the case library (`/teacher/cases`, #1604; the
// old `/home#!/cases` redirects there): its tabs and the filters of "My
// cases" in the URL, each row's status, designs, visible action and "⋯" menu
// with its disabled reasons, the actions and their notices, the delete
// confirmation, the sharing switch with its publication dialog, "Shared by
// others" with its import, and the empty tabs, and the redirect of an old
// bookmark. Written against the AngularJS page of epic #1008 (#1601), they
// kept their assertions.
//
// Each test makes its own cases through the API, titled with a stamp unique
// to the run, the project and the test, and finds its rows by their titles.
import { test, expect } from "../support/fixtures.js";
import * as api from "../support/case-api.js";
import * as designApi from "../support/design-api.js";
import { uniqueTitle } from "../support/activity-data.js";
import { TeacherCases, showCaseLists } from "../support/cases.js";
import { TeacherDesigns } from "../support/designs.js";
import { routeCaseAsSharedByAnotherTeacher, routeCaseList } from "../support/case-routes.js";
import { expectRoute, legacyHomeUrl } from "../support/app-routes.js";

// The cases each tab lists, by the API's account.
async function tabCounts(teacherApi) {
    return {
        mine:     (await api.listCases(teacherApi, "own")).length,
        shared:   (await api.listCases(teacherApi, "public")).length,
        archived: (await api.listCases(teacherApi, "archived")).length,
    };
}

// A ready case: its PDF rendered, so its status is "Ready".
async function readyCase(teacherApi, title, options = {}) {
    const caseId = await api.createCase(teacherApi, title, options);
    await api.waitForRenderedPages(teacherApi, caseId);
    return caseId;
}

test.describe("cases tabs", () => {
    test("the tabs count the teacher's cases and live in the URL", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "tabs");
        const archivedTitle = uniqueTitle(testInfo, "tabs archived");
        await api.createCase(teacherApi, title);
        const archivedId = await api.createCase(teacherApi, archivedTitle);
        await api.setCaseArchived(teacherApi, archivedId, true);
        const counts = await tabCounts(teacherApi);

        const cases = new TeacherCases(page, t);
        await cases.open();
        for (const [tab, count] of Object.entries(counts)) {
            await cases.expectTabCount(tab, count);
        }
        await cases.expectCurrentTab("mine");
        await expect(cases.rowLink(title)).toBeVisible();
        await expect(cases.rowLink(archivedTitle)).toBeHidden();

        await cases.selectTab("shared");
        await cases.expectQuery({ tab: "shared" });
        await expect(cases.rowLink(title)).toBeHidden();

        await cases.selectTab("archived");
        await cases.expectQuery({ tab: "archived" });
        await expect(cases.rowLink(archivedTitle)).toBeVisible();
        await expect(cases.rowLink(title)).toBeHidden();

        // Back returns to the previous tab, and a reload keeps the tab.
        await page.goBack();
        await cases.expectQuery({ tab: "shared" });
        await cases.expectCurrentTab("shared");
        await page.goForward();
        await cases.expectQuery({ tab: "archived" });
        await page.reload();
        await cases.expectLoaded();
        await cases.expectCurrentTab("archived");
        await expect(cases.rowLink(archivedTitle)).toBeVisible();

        await cases.selectTab("mine");
        await cases.expectQuery({});

        // The URL opens a tab directly.
        await cases.open({ tab: "archived" });
        await cases.expectCurrentTab("archived");
        await expect(cases.rowLink(archivedTitle)).toBeVisible();
    });

    // The old AngularJS URL opens the React page, with its query: `GET
    // /home` redirects to /teacher/ and the React app reads the `#!` route
    // (#1622).
    test("an old /home#!/cases bookmark opens the React page with its query", async ({
        page, t,
    }) => {
        const cases = new TeacherCases(page, t);
        await page.goto(legacyHomeUrl("/cases", { tab: "archived" }));
        await expect.poll(() => new URL(page.url()).pathname).toBe("/teacher/cases");
        // `GET /home` redirects to /teacher/ and the React app reads the
        // fragment (#1622): the address bar shows the React URL, no `#!`.
        expect(new URL(page.url()).hash).toBe("");
        await cases.expectLoaded();
        await cases.expectQuery({ tab: "archived" });
        await cases.expectCurrentTab("archived");
    });

    test("the head leads to a new case, the shared cases and a new design", async ({
        page, t,
    }) => {
        const cases = new TeacherCases(page, t);
        await cases.open();
        await cases.importSharedButton.click();
        await cases.expectCurrentTab("shared");
        await cases.expectQuery({ tab: "shared" });

        await cases.newCaseButton.click();
        await expectRoute(page, "/cases/new");

        await cases.open();
        await cases.designLink.click();
        await expect.poll(() => new URL(page.url()).pathname).toBe("/teacher/designs/new");
    });

    test("each tab says when it has no cases", async ({ page, t }) => {
        await showCaseLists(page, { own: [], public: [], archived: [] });
        const cases = new TeacherCases(page, t);
        await cases.open();
        await cases.expectTabCount("mine", 0);
        await expect(cases.emptyLine("empty_cases_message")).toBeVisible();
        await expect(cases.searchBox).toBeHidden();
        await page.getByRole("main").getByRole("link", { name: t("empty_cases_link") }).click();
        await expectRoute(page, "/cases/new");

        await cases.open({ tab: "shared" });
        await expect(cases.emptyLine("cases_shared_empty")).toBeVisible();
        await cases.open({ tab: "archived" });
        await expect(cases.emptyLine("empty_archived_cases_message")).toBeVisible();
    });
});

test.describe("cases filters", () => {
    test("the status chips and the search of My cases live in the URL", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const stamp = uniqueTitle(testInfo, "filters");
        const readyTitle = `${stamp} ready`;
        const sharedTitle = `${stamp} shared`;
        const inUseTitle = `${stamp} in use`;
        await readyCase(teacherApi, readyTitle);
        await readyCase(teacherApi, sharedTitle, { visibility: "public" });
        const inUseId = await readyCase(teacherApi, inUseTitle);
        await api.useCaseInLaunchedActivity(teacherApi, inUseId, `${stamp} design`);

        const cases = new TeacherCases(page, t);
        await cases.open();
        await cases.expectActiveChip("all");
        await cases.search(stamp);
        await cases.expectQuery({ q: stamp });
        for (const title of [readyTitle, sharedTitle, inUseTitle]) {
            await expect(cases.rowLink(title)).toBeVisible();
        }
        await expect(cases.showing(3, 3)).toBeVisible();

        await cases.statusChip("in-use").click();
        await cases.expectQuery({ status: "in-use", q: stamp });
        await cases.expectActiveChip("in-use");
        await expect(cases.rowLink(inUseTitle)).toBeVisible();
        await expect(cases.rowLink(readyTitle)).toBeHidden();

        await cases.statusChip("shared").click();
        await cases.expectQuery({ status: "shared", q: stamp });
        await expect(cases.rowLink(sharedTitle)).toBeVisible();
        await expect(cases.rowLink(readyTitle)).toBeHidden();
        await expect(cases.rowLink(inUseTitle)).toBeHidden();

        // "Ready" lists the ready cases, shared or not, and not the one in use.
        await cases.statusChip("ready").click();
        await cases.expectQuery({ status: "ready", q: stamp });
        await expect(cases.rowLink(readyTitle)).toBeVisible();
        await expect(cases.rowLink(sharedTitle)).toBeVisible();
        await expect(cases.rowLink(inUseTitle)).toBeHidden();

        // Back returns to the previous filter; a reload keeps both.
        await page.goBack();
        await cases.expectQuery({ status: "shared", q: stamp });
        await cases.expectActiveChip("shared");
        await page.reload();
        await cases.expectLoaded();
        await cases.expectActiveChip("shared");
        await expect(cases.searchBox).toHaveValue(stamp);
        await expect(cases.rowLink(sharedTitle)).toBeVisible();

        // A search that matches nothing, and the button that clears it all.
        await cases.search(`${stamp} nothing like this`);
        await expect(cases.noMatches).toBeVisible();
        await cases.clearFiltersButton.click();
        await cases.expectQuery({});
        await cases.expectActiveChip("all");
        await expect(cases.searchBox).toHaveValue("");

        // A tab clears the filters.
        await cases.open({ status: "in-use", q: stamp });
        await expect(cases.rowLink(inUseTitle)).toBeVisible();
        await cases.selectTab("archived");
        await cases.expectQuery({ tab: "archived" });
        await cases.selectTab("mine");
        await cases.expectQuery({});
        await cases.expectActiveChip("all");
    });

    test("the PDF error chip shows only while a case has one", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "pdf error");
        const caseId = await readyCase(teacherApi, title);
        const cases = new TeacherCases(page, t);

        await cases.open({ q: title });
        await expect(cases.statusChip("pdf-error")).toBeHidden();

        // The render job of this case failed, as the server would report it.
        const failed = caseItem => ({
            ...caseItem,
            documentProcessing: { ...caseItem.documentProcessing, status: "failed" },
        });
        await routeCaseList(page, "own", list => list.map(caseItem => (caseItem.id === caseId
            ? failed(caseItem)
            : caseItem)));
        await cases.open({ q: title });
        await expect(cases.statusChip("pdf-error")).toBeVisible();
        await cases.statusChip("pdf-error").click();
        await cases.expectQuery({ status: "pdf-error", q: title });
        await expect(cases.rowLink(title)).toBeVisible();
        await expect(await cases.cell(title, "cases_col_status"))
            .toHaveText(t("cases_status_pdf_error"));
        await expect(cases.rowAction(title, "cases_action_replace_pdf")).toBeVisible();
        await cases.rowAction(title, "cases_action_replace_pdf").click();
        await expectRoute(page, `/cases/${caseId}/edit`);
    });

    test("Show more lists twenty more cases", async ({ page, t, teacherApi }, testInfo) => {
        const stamp = uniqueTitle(testInfo, "more");
        const caseId = await api.createCase(teacherApi, `${stamp} 1`);
        const stored = (await api.listCases(teacherApi)).find(caseItem => caseItem.id === caseId);
        // Twenty-one cases, newest first: the stored case and copies of it.
        const own = Array.from({ length: 21 }, (_, index) => ({
            ...stored,
            id:        caseId + 1000 + index,
            title:     `${stamp} ${21 - index}`,
            createdAt: new Date(Date.parse(stored.createdAt) - index * 1000).toISOString(),
        }));
        await showCaseLists(page, { own });

        const cases = new TeacherCases(page, t);
        await cases.open();
        await expect(cases.showing(20, 21)).toBeVisible();
        await expect(cases.rowLink(`${stamp} 21`)).toBeVisible();
        await expect(cases.rowLink(`${stamp} 1`)).toBeHidden();
        await page.getByRole("button", { name: t("cases_show_more"), exact: true }).click();
        await expect(cases.showing(21, 21)).toBeVisible();
        await expect(cases.rowLink(`${stamp} 1`)).toBeVisible();
    });
});

test.describe("cases rows", () => {
    test("a row shows the case's details, status, designs and sharing", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const stamp = uniqueTitle(testInfo, "row");
        const readyTitle = `${stamp} ready`;
        const inUseTitle = `${stamp} in use`;
        await readyCase(teacherApi, readyTitle, { pages: 2 });
        const inUseId = await readyCase(teacherApi, inUseTitle, { visibility: "public" });
        await api.useCaseInLaunchedActivity(teacherApi, inUseId, `${stamp} design`);
        const spanish = (await (await teacherApi.get("/languages")).json()).result
            .find(language => language.code === "es_CL");

        const cases = new TeacherCases(page, t);
        await cases.open({ q: stamp });
        const pages = t("cases_meta_pages_other", { count: 2 });
        await expect(cases.row(readyTitle)).toContainText(`${pages} · ${spanish.native_name}`);
        await expect(await cases.cell(readyTitle, "cases_col_status"))
            .toHaveText(t("cases_status_ready"));
        await expect(await cases.cell(readyTitle, "cases_col_designs"))
            .toHaveText(t("cases_designs_none"));
        await expect(cases.shareSwitch(readyTitle)).toHaveAttribute("aria-checked", "false");
        await expect(cases.rowAction(readyTitle, "cases_action_edit")).toBeVisible();

        await expect(await cases.cell(inUseTitle, "cases_col_status"))
            .toHaveText(t("cases_status_in_use_one", { count: 1 }));
        await expect(await cases.cell(inUseTitle, "cases_col_designs"))
            .toHaveText(t("cases_designs_one", { count: 1 }));
        // A case in use keeps its sharing editable.
        await expect(cases.shareSwitch(inUseTitle)).toHaveAttribute("aria-checked", "true");
        await expect(cases.shareSwitch(inUseTitle)).toBeEnabled();
        await expect(cases.rowAction(inUseTitle, "cases_action_duplicate_to_edit")).toBeVisible();
    });

    test("each row's menu offers its actions, Delete last and disabled with its reason", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const stamp = uniqueTitle(testInfo, "menu");
        const readyTitle = `${stamp} ready`;
        const inUseTitle = `${stamp} in use`;
        const archivedTitle = `${stamp} archived`;
        await api.createCase(teacherApi, readyTitle);
        const inUseId = await api.createCase(teacherApi, inUseTitle);
        await api.useCaseInLaunchedActivity(teacherApi, inUseId, `${stamp} design`);
        const archivedId = await api.createCase(teacherApi, archivedTitle);
        await api.setCaseArchived(teacherApi, archivedId, true);

        const cases = new TeacherCases(page, t);
        await cases.open({ q: stamp });
        await cases.openRowMenu(readyTitle);
        await cases.expectMenuEntries([
            "cases_action_view", "cases_new_design_action", "cases_action_duplicate",
            "cases_action_archive", "cases_action_delete",
        ]);
        await cases.expectMenuEntryEnabled("cases_action_delete");
        await cases.closeMenu();

        await cases.openRowMenu(inUseTitle);
        await cases.expectMenuEntries([
            "cases_action_view", "cases_new_design_action", "cases_action_duplicate",
            "cases_action_archive", "cases_action_delete",
        ]);
        await cases.expectMenuEntryDisabled("cases_action_delete",
            t("cases_delete_in_use_one", { count: 1 }));
        await cases.closeMenu();

        // An archived case: Restore is its action; no new design and no
        // Archive; its sharing cannot change until it is restored.
        await cases.open({ tab: "archived" });
        await expect(cases.rowAction(archivedTitle, "cases_action_restore")).toBeVisible();
        await expect(cases.shareSwitch(archivedTitle)).toBeDisabled();
        await expect(cases.shareSwitch(archivedTitle))
            .toHaveAccessibleDescription(t("cases_sharing_disabled_archived"));
        await cases.openRowMenu(archivedTitle);
        await cases.expectMenuEntries([
            "cases_action_view", "cases_action_duplicate", "cases_action_delete",
        ]);
        await cases.closeMenu();
    });

    test("the row actions open the case, its form and a new design", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const stamp = uniqueTitle(testInfo, "actions");
        const title = `${stamp} ready`;
        const inUseTitle = `${stamp} in use`;
        const caseId = await api.createCase(teacherApi, title);
        const inUseId = await api.createCase(teacherApi, inUseTitle);
        await api.useCaseInLaunchedActivity(teacherApi, inUseId, `${stamp} design`);
        const cases = new TeacherCases(page, t);

        await cases.open({ q: stamp });
        await cases.rowLink(title).click();
        await expectRoute(page, `/cases/${caseId}`);

        await cases.open({ q: stamp });
        await cases.runRowMenuAction(title, "cases_action_view");
        await expectRoute(page, `/cases/${caseId}`);

        await cases.open({ q: stamp });
        await cases.rowAction(title, "cases_action_edit").click();
        await expectRoute(page, `/cases/${caseId}/edit`);

        await cases.open({ q: stamp });
        await cases.runRowMenuAction(title, "cases_new_design_action");
        await expect.poll(() => new URL(page.url()).pathname).toBe("/teacher/designs/new");
        // The create page drops `?caseId=` once it reads it, and the React
        // library reaches it through the router, before the URL can be read
        // (#1604): the page shows the case it preselected instead.
        await expect(new TeacherDesigns(page, t).selectedCase(title)).toBeVisible();

        // "Duplicate to edit" opens the copy of a case in use in its form.
        await cases.open({ q: stamp });
        await cases.rowAction(inUseTitle, "cases_action_duplicate_to_edit").click();
        const copy = await api.newestCopyOf(teacherApi, inUseId);
        await expectRoute(page, `/cases/${copy.id}/edit`);
    });
});

test.describe("cases actions", () => {
    test("duplicating names the copy, with Edit copy", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "duplicate");
        const caseId = await api.createCase(teacherApi, title);
        const cases = new TeacherCases(page, t);

        await cases.open({ q: title });
        await cases.runRowMenuAction(title, "cases_action_duplicate");
        const copy = await api.newestCopyOf(teacherApi, caseId);
        expect(copy.visibility).toBe("private");
        const message = t("cases_notice_duplicated", { title: copy.title });
        await expect(cases.notice(message)).toContainText(message);
        await cases.noticeAction(message, "cases_notice_edit_copy").click();
        await expectRoute(page, `/cases/${copy.id}/edit`);
    });

    test("archiving moves a case to Archived, with undo, and restoring returns it", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "archive");
        const caseId = await api.createCase(teacherApi, title);
        const archived = async () => (await api.getCase(teacherApi, caseId)).archived;
        const archivedNotice = t("cases_notice_archived", { title });
        const cases = new TeacherCases(page, t);

        await cases.open({ q: title });
        await cases.runRowMenuAction(title, "cases_action_archive");
        await expect(cases.notice(archivedNotice)).toContainText(archivedNotice);
        await expect(cases.rowLink(title)).toBeHidden();
        await expect.poll(archived).toBe(true);

        // "Undo" restores it at once.
        await cases.noticeAction(archivedNotice, "cases_notice_undo").click();
        await expect(cases.rowLink(title)).toBeVisible();
        await expect.poll(archived).toBe(false);

        await cases.runRowMenuAction(title, "cases_action_archive");
        await expect(cases.notice(archivedNotice)).toContainText(archivedNotice);
        await cases.selectTab("archived");
        await expect(cases.rowLink(title)).toBeVisible();
        await cases.rowAction(title, "cases_action_restore").click();
        const restoredNotice = t("cases_notice_restored", { title });
        await expect(cases.notice(restoredNotice)).toContainText(restoredNotice);
        await expect(cases.rowLink(title)).toBeHidden();
        await expect.poll(archived).toBe(false);
    });

    test("deleting asks first, names the designs that lose the case, and deletes it", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "delete");
        const designTitle = `${title} design`;
        const caseId = await api.createCase(teacherApi, title);
        await api.createDesignWithCase(teacherApi, caseId, designTitle);
        const cases = new TeacherCases(page, t);

        await cases.open({ q: title });
        await cases.runRowMenuAction(title, "cases_action_delete");
        const dialog = cases.deleteDialog(title);
        await expect(dialog).toBeVisible();
        await expect(dialog).toContainText(t("cases_delete_dialog_body"));
        await expect(dialog).toContainText(t("cases_delete_dialog_designs_one", { count: 1 }));
        await expect(dialog.getByRole("listitem").filter({ hasText: designTitle })).toBeVisible();
        await expect(dialog).toContainText(t("cases_delete_dialog_copies"));

        // Cancel keeps the case.
        await cases.deleteDialogButton(title, "cancel").last().click();
        await expect(dialog).toBeHidden();
        expect(await api.caseStatus(teacherApi, caseId)).toBe(200);

        await cases.runRowMenuAction(title, "cases_action_delete");
        await cases.deleteDialogButton(title, "cases_delete_dialog_confirm").click();
        const message = t("cases_notice_deleted", { title });
        await expect(cases.notice(message)).toContainText(message);
        await expect(cases.rowLink(title)).toBeHidden();
        expect(await api.caseStatus(teacherApi, caseId)).toBe(404);
    });

    test("the delete dialog offers to archive instead", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "archive instead");
        const caseId = await api.createCase(teacherApi, title);
        const cases = new TeacherCases(page, t);

        await cases.open({ q: title });
        await cases.runRowMenuAction(title, "cases_action_delete");
        await expect(cases.deleteDialog(title))
            .toContainText(t("cases_delete_dialog_designs_none"));
        await cases.deleteDialogButton(title, "cases_delete_dialog_archive").click();
        const message = t("cases_notice_archived", { title });
        await expect(cases.notice(message)).toContainText(message);
        await expect.poll(async () => (await api.getCase(teacherApi, caseId)).archived).toBe(true);

        // An archived case's dialog does not offer it.
        await cases.open({ tab: "archived" });
        await cases.runRowMenuAction(title, "cases_action_delete");
        await expect(cases.deleteDialog(title)).toBeVisible();
        await expect(cases.deleteDialogButton(title, "cases_delete_dialog_archive")).toHaveCount(0);
        await cases.deleteDialogButton(title, "cases_delete_dialog_confirm").click();
        await expect(cases.rowLink(title)).toBeHidden();
        expect(await api.caseStatus(teacherApi, caseId)).toBe(404);
    });
});

test.describe("cases sharing", () => {
    test("sharing a case asks first, and stopping says what the designs keep", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "share");
        const caseId = await api.createCase(teacherApi, title);
        const visibility = async () => (await api.getCase(teacherApi, caseId)).visibility;
        const cases = new TeacherCases(page, t);

        await cases.open({ q: title });
        await cases.shareSwitch(title).click();
        await expect(cases.publicationDialog).toContainText(t("case_publication_notice_body"));
        await cases.cancelPublication();
        await expect(cases.shareSwitch(title)).toHaveAttribute("aria-checked", "false");
        expect(await visibility()).toBe("private");

        await cases.shareSwitch(title).click();
        await cases.confirmPublication();
        await expect(cases.shareSwitch(title)).toHaveAttribute("aria-checked", "true");
        await expect.poll(visibility).toBe("public");

        // A public design that uses the case becomes private with it.
        const designId = await api.createDesignWithCase(teacherApi, caseId, `${title} design`);
        await designApi.toggleDesignShared(teacherApi, designId);
        await cases.open({ q: title });
        await cases.shareSwitch(title).click();
        await expect(cases.publicationDialog).toBeHidden();
        await expect(cases.shareSwitch(title)).toHaveAttribute("aria-checked", "false");
        await expect(cases.message(t("ethical_cases_designs_made_private_one", { count: 1 })))
            .toBeVisible();
        await expect(cases.message(t("ethical_cases_designs_keeping_access_none", { count: 0 })))
            .toBeVisible();
        await expect.poll(visibility).toBe("private");
        expect((await designApi.getDesign(teacherApi, designId)).visibility).toBe("private");
    });
});

test.describe("cases shared by others", () => {
    test("lists another teacher's case, and importing makes a private copy", async ({
        page, t, teacherApi,
    }, testInfo) => {
        // The development seed has one teacher, so a public case of this
        // teacher's is shown as another teacher's (support/case-routes.js);
        // the import makes a real copy on the server.
        const title = uniqueTitle(testInfo, "import");
        const author = "E2E Another Teacher";
        const caseId = await api.createCase(teacherApi, title, { visibility: "public" });
        await routeCaseAsSharedByAnotherTeacher(page, { caseId, author });
        const cases = new TeacherCases(page, t);

        await cases.open({ tab: "shared" });
        await expect(page.getByRole("main")).toContainText(t("cases_shared_banner_choose"));
        await cases.searchShared(title);
        await expect(cases.row(title)).toContainText(author);
        await expect(cases.row(title)).toContainText("CC BY 4.0");
        await expect(cases.row(title)).toContainText(t("rights_status_own_work"));
        await expect(cases.sharedNewDesignLink(title)).toHaveAttribute("href",
            new RegExp(`/teacher/designs/new\\?caseId=${caseId}$`));

        await cases.importButton(title).click();
        const copy = await api.newestCopyOf(teacherApi, caseId);
        expect(copy.visibility).toBe("private");
        const message = t("cases_notice_imported", { title: copy.title });
        await expect(cases.notice(message)).toContainText(message);
        await expect(cases.noticeAction(message, "cases_notice_edit_copy")).toBeVisible();
        await expect(cases.row(title)).toContainText(t("cases_shared_imported"));
        await expect(cases.viewCopyLink(title)).toBeVisible();

        await cases.noticeAction(message, "cases_notice_show_in_mine").click();
        await cases.expectCurrentTab("mine");
        await cases.expectQuery({});
        await cases.search(copy.title);
        await expect(cases.rowLink(copy.title)).toBeVisible();

        await cases.selectTab("shared");
        await cases.searchShared(title);
        await cases.viewCopyLink(title).click();
        await expectRoute(page, `/cases/${copy.id}`);
    });
});
