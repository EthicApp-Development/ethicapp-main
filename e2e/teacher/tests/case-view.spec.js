// Characterization tests of the case view (`/teacher/cases/:id`, #1606; the
// old `/home#!/cases/:id` redirects there): its head, byline, facts and
// "Where it is used"; its actions and "⋯" menu for the author, for a case in
// use, for an archived case and for another teacher's shared case, with
// "Open PDF" first in it, which opens the PDF in a new tab (#1641); its tabs:
// the case text with its rendered pages and the PDF while they are not
// ready, the material and the rights; "← Cases" back to the list as the
// teacher left it; and a case it cannot show (epic #1008, #1601). The PDF's
// frame carries the shared viewer's fragment after the PDF's URL. The
// analysis tabs have their own spec, case-analyses.spec.js.
import { test, expect } from "../support/fixtures.js";
import * as api from "../support/case-api.js";
import { uniqueTitle } from "../support/activity-data.js";
import { TeacherCaseView } from "../support/case-view.js";
import { TeacherCases } from "../support/cases.js";
import { routeCaseAnalyses } from "../support/case-analyses.js";
import {
    caseDocument, caseVideo, googleDocumentId, googleDocumentOpeningUrl,
    routeCaseAsSharedByAnotherTeacher,
    routeCaseMaterial, routeCaseRenderPending, routeOutsideHosts, youtubeId,
} from "../support/case-routes.js";
import { currentRoute, expectRoute } from "../support/app-routes.js";

// A case whose PDF of `pages` pages is rendered.
async function readyCase(teacherApi, title, options = {}) {
    const caseId = await api.createCase(teacherApi, title, options);
    await api.waitForRenderedPages(teacherApi, caseId, { pageCount: options.pages ?? 1 });
    return caseId;
}

// A language's name as the case form lists it.
async function languageName(teacherApi, code) {
    const { result } = await (await teacherApi.get("/languages")).json();
    return result.find(language => language.code === code).native_name;
}

// A long date in the UI language, as the byline writes it.
function longDate(value, appLocale) {
    return new Intl.DateTimeFormat(appLocale.replace("_", "-"), {
        dateStyle: "long", timeZone: "America/Santiago",
    }).format(new Date(value));
}

test.describe("case view head", () => {
    test("the author sees the title, byline, facts and the designs that use the case", async ({
        page, t, appLocale, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "view");
        const designTitle = `${title} design`;
        const caseId = await readyCase(teacherApi, title);
        const designId = await api.createDesignWithCase(teacherApi, caseId, designTitle);
        const stored = await api.getCase(teacherApi, caseId);
        await routeCaseAnalyses(page, caseId);

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await expect(view.heading).toHaveText(title);
        const { authorFirstname, authorLastname } = api.SUITE_AUTHOR;
        await expect(view.byline).toContainText(`${authorFirstname} ${authorLastname}`);
        await expect(view.byline).toContainText(t("case_view_created", {
            date: longDate(stored.createdAt, appLocale),
        }));
        await view.expectFacts([
            t("cases_status_ready"),
            t("case_view_chip_private"),
            await languageName(teacherApi, "es_CL"),
            "CC BY 4.0",
            t("rights_status_own_work"),
            t("cases_meta_pages_one", { count: 1 }),
        ]);

        await expect(view.uses).toContainText(t("case_view_uses_total_one", { count: 1 }));
        await expect(view.uses).toContainText(t("case_view_uses_own_one", { count: 1 }));
        await expect(view.useLink(designTitle)).toHaveAttribute("href",
            new RegExp(`/teacher/designs/${designId}$`));

        await expect(view.newDesignLink).toHaveAttribute("href",
            new RegExp(`/teacher/designs/new\\?caseId=${caseId}$`));
        await expect(view.action("cases_action_edit")).toBeVisible();
        await view.openMenu();
        await view.expectMenuEntries([
            "case_view_open_pdf",
            "cases_action_duplicate", "cases_action_archive", "cases_action_delete",
        ]);
        await expect(view.menuEntry("cases_action_delete"))
            .not.toHaveAttribute("aria-disabled", "true");
        await expect(view.openPdfEntry)
            .toHaveAttribute("href", `/uploads/cases/${caseId}/case.pdf`);
        await expect(view.openPdfEntry).toHaveAttribute("target", "_blank");
        // "Open PDF" opens the protected PDF in a new tab, and the menu closes.
        expect(await view.openPdfFromMenu())
            .toEqual({ path: `/uploads/cases/${caseId}/case.pdf`, status: 200 });
        await expect(page.getByRole("menuitem")).toHaveCount(0);
        await expectRoute(page, `/cases/${caseId}`);

        await view.action("cases_action_edit").click();
        await expectRoute(page, `/cases/${caseId}/edit`);
    });

    test("a case in use offers Duplicate to edit, and cannot be deleted", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "in use");
        const caseId = await readyCase(teacherApi, title);
        await api.useCaseInLaunchedActivity(teacherApi, caseId, `${title} design`);
        await routeCaseAnalyses(page, caseId);

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await expect(view.facts.first()).toHaveText(t("cases_status_in_use_one", { count: 1 }));
        await expect(view.action("cases_action_edit")).toBeHidden();
        await view.openMenu();
        await view.expectMenuEntryDisabled("cases_action_delete",
            t("cases_delete_in_use_one", { count: 1 }));
        await view.closeMenu();

        await view.action("cases_action_duplicate_to_edit").click();
        const copy = await api.newestCopyOf(teacherApi, caseId);
        await expectRoute(page, `/cases/${copy.id}/edit`);
    });

    test("duplicating and archiving stay on the view and say so", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "view actions");
        const caseId = await api.createCase(teacherApi, title);
        await routeCaseAnalyses(page, caseId);
        const view = new TeacherCaseView(page, t);

        await view.open(caseId);
        await view.runMenuAction("cases_action_duplicate");
        await expect(view.message(t("ethical_cases_duplicate_success"))).toBeVisible();
        const copy = await api.newestCopyOf(teacherApi, caseId);
        expect(copy.title).not.toBe(title);
        await expectRoute(page, `/cases/${caseId}`);

        // An archived case: the chip, Restore instead of Archive, and no new design.
        await view.runMenuAction("cases_action_archive");
        await expect(view.message(t("ethical_cases_archive_success"))).toBeVisible();
        await expect(view.facts.filter({ hasText: t("case_view_chip_archived") })).toHaveCount(1);
        await expect(view.newDesignLink).toBeHidden();
        await expect.poll(async () => (await api.getCase(teacherApi, caseId)).archived).toBe(true);
        await view.openMenu();
        await view.expectMenuEntries([
            "case_view_open_pdf",
            "cases_action_duplicate", "cases_action_restore", "cases_action_delete",
        ]);
        await view.menuEntry("cases_action_restore").click();
        await expect(view.message(t("ethical_cases_unarchive_success"))).toBeVisible();
        await expect(view.facts.filter({ hasText: t("case_view_chip_archived") })).toHaveCount(0);
        await expect.poll(async () => (await api.getCase(teacherApi, caseId)).archived).toBe(false);
    });

    test("deleting asks first, then returns to the list and says so", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "view delete");
        const caseId = await api.createCase(teacherApi, title);
        await routeCaseAnalyses(page, caseId);
        const view = new TeacherCaseView(page, t);
        const cases = new TeacherCases(page, t);

        await cases.open({ q: title });
        await cases.rowLink(title).click();
        await view.expectViewOf(caseId, title);
        await view.runMenuAction("cases_action_delete");
        const dialog = view.deleteDialog(title);
        await expect(dialog).toContainText(t("cases_delete_dialog_designs_none"));
        await dialog.getByRole("button", { name: t("cases_delete_dialog_confirm"), exact: true })
            .click();
        // The list as the teacher left it.
        await expectRoute(page, "/cases", { q: title });
        await expect(view.message(t("cases_notice_deleted", { title }))).toBeVisible();
        expect(await api.caseStatus(teacherApi, caseId)).toBe(404);
    });

    test("another teacher's shared case offers Import, then the copy", async ({
        page, t, teacherApi,
    }, testInfo) => {
        // A public case of this teacher's shown as another teacher's
        // (support/case-routes.js); the import makes a real copy.
        const title = uniqueTitle(testInfo, "view import");
        const author = "E2E Another Teacher";
        const caseId = await api.createCase(teacherApi, title, { visibility: "public" });
        await routeCaseAsSharedByAnotherTeacher(page, { caseId, author });
        await routeCaseAnalyses(page, caseId);

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await expect(view.byline).toContainText(author);
        await expect(view.facts.filter({ hasText: t("case_view_chip_shared") })).toHaveCount(1);
        // Another teacher's "⋯" menu holds only "Open PDF" (#1641).
        await view.openMenu();
        await view.expectMenuEntries(["case_view_open_pdf"]);
        expect(await view.openPdfFromMenu())
            .toEqual({ path: `/uploads/cases/${caseId}/case.pdf`, status: 200 });
        await expect(view.newDesignLink).toBeVisible();
        await expect(view.uses).toContainText(t("case_view_uses_yours_none"));
        await expect(view.addAnalysisButton).toBeHidden();

        await view.action("case_view_action_import").click();
        await expect(view.message(t("ethical_cases_import_success"))).toBeVisible();
        const copy = await api.newestCopyOf(teacherApi, caseId);
        const viewCopy = view.action("case_view_action_view_copy");
        await expect(viewCopy).toBeVisible();
        await expect(view.action("case_view_action_import")).toBeHidden();
        await viewCopy.click();
        await view.expectViewOf(copy.id, copy.title);
    });
});

test.describe("case view tabs", () => {
    test("the case text shows the rendered pages, and the rights tab the case's rights", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "pages");
        const caseId = await readyCase(teacherApi, title, { pages: 2 });
        await routeCaseAnalyses(page, caseId);

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await view.expectTabs([t("case_analysis_tab_case_text"), t("case_view_tab_rights")]);
        await expect(view.caseTextTab).toHaveAttribute("aria-selected", "true");
        await expect(view.renderedPage(1)).toBeVisible();
        await expect(view.renderedPage(2)).toBeAttached();
        await expect(view.renderedPages).toHaveCount(2);
        await expect(view.embeddedPdf).toHaveCount(0);
        await expect(view.openPdfLink).toHaveAttribute("href", `/uploads/cases/${caseId}/case.pdf`);
        // The pages are served by the protected uploads endpoint.
        const image = await view.renderedPage(1).getAttribute("src");
        expect((await page.request.get(image)).status()).toBe(200);

        await view.selectTab(view.rightsTab);
        await expect(view.panel).toContainText(api.SUITE_AUTHOR.authorEmail);
        await expect(view.panel).toContainText("Creative Commons Attribution 4.0 International");
        await expect(view.panel.getByRole("link", { name: /Creative Commons Attribution 4\.0/ }))
            .toHaveAttribute("href", "https://creativecommons.org/licenses/by/4.0/");
        await expect(view.panel).toContainText(t("rights_status_own_work"));
        await expect(view.main).toContainText(t("case_view_rights_no_details"));

        await view.selectTab(view.caseTextTab);
        await expect(view.renderedPage(1)).toBeVisible();
    });

    test("the case text falls back to the PDF while its pages are being rendered", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "pending");
        const caseId = await readyCase(teacherApi, title);
        await routeCaseRenderPending(page, caseId);
        await routeCaseAnalyses(page, caseId);

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await expect(view.facts.first()).toHaveText(t("cases_status_processing"));
        await expect(view.processingNote).toBeVisible();
        await expect(view.renderedPages).toHaveCount(0);
        // The shared viewer hides the browser's PDF toolbar with a fragment
        // after the PDF's URL (frontend-shared/case-material/caseDocument.js).
        await expect(view.embeddedPdf)
            .toHaveAttribute("src", new RegExp(`^/uploads/cases/${caseId}/case\\.pdf(#|$)`));
        await expect(view.openPdfLink).toHaveAttribute("href", `/uploads/cases/${caseId}/case.pdf`);
        // The menu offers the PDF while the pages are being rendered (#1641).
        await view.openMenu();
        await expect(view.openPdfEntry)
            .toHaveAttribute("href", `/uploads/cases/${caseId}/case.pdf`);
        await view.closeMenu();
    });

    test("the material tab lists the case's videos and documents", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "material");
        const caseId = await readyCase(teacherApi, title);
        const videoTitle = `${title} video`;
        const documentName = `${title} document`;
        await routeOutsideHosts(page);
        await routeCaseMaterial(page, caseId, {
            videos:    [caseVideo(youtubeId(1), 1, { title: videoTitle })],
            documents: [caseDocument(googleDocumentId(1), 1, { name: documentName })],
        });
        await routeCaseAnalyses(page, caseId);

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await view.expectTabs([
            t("case_analysis_tab_case_text"),
            t("case_view_tab_material"),
            t("case_view_tab_rights"),
        ]);
        await expect(view.materialTab).toHaveAccessibleName(`${t("case_view_tab_material")} 2`);
        await view.expectFacts([
            t("cases_status_ready"),
            t("case_view_chip_private"),
            await languageName(teacherApi, "es_CL"),
            "CC BY 4.0",
            t("rights_status_own_work"),
            [
                t("cases_meta_pages_one", { count: 1 }),
                t("cases_meta_videos_one", { count: 1 }),
                t("cases_meta_documents_one", { count: 1 }),
            ].join(" · "),
        ]);

        await view.selectTab(view.materialTab);
        await expect(view.panel).toContainText(videoTitle);
        await expect(view.documentLink(documentName)).toHaveAttribute("href",
            googleDocumentOpeningUrl(googleDocumentId(1)));
    });
});

test.describe("case view navigation", () => {
    test("← Cases returns to the list with the tab and the filters it had", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "back");
        const archivedTitle = `${title} archived`;
        const caseId = await api.createCase(teacherApi, title);
        const archivedId = await api.createCase(teacherApi, archivedTitle);
        await api.setCaseArchived(teacherApi, archivedId, true);
        const cases = new TeacherCases(page, t);
        const view = new TeacherCaseView(page, t);

        await cases.open({ status: "shared" });
        await cases.statusChip("all").click();
        await cases.search(title);
        await cases.rowLink(title).click();
        await view.expectViewOf(caseId, title);
        await view.backLink.click();
        await cases.expectLoaded();
        await cases.expectQuery({ q: title });
        await expect(cases.rowLink(title)).toBeVisible();

        await cases.open({ tab: "archived" });
        await cases.rowLink(archivedTitle).click();
        await view.expectViewOf(archivedId, archivedTitle);
        await view.backLink.click();
        await cases.expectLoaded();
        await cases.expectQuery({ tab: "archived" });
        await cases.expectCurrentTab("archived");

        // Opened directly, the view returns to My cases.
        await view.open(caseId);
        await view.backLink.click();
        await cases.expectLoaded();
        await cases.expectQuery({});
    });

    test("a case that does not exist, or that the teacher cannot read, is not found", async ({
        page, t,
    }) => {
        // The server answers 404 alike for a missing case and for another
        // teacher's private case (GET /cases/:id).
        const view = new TeacherCaseView(page, t);
        await view.openMissing(2_000_000_000);
        await expect(view.loadError("case_view_not_found")).toBeVisible();
        await expect(view.heading).toHaveCount(0);

        await view.openMissing("not-a-case");
        await expect(view.loadError("case_view_not_found")).toBeVisible();
        await view.backLink.click();
        await expect.poll(() => currentRoute(page).path).toBe("/cases");
    });
});
