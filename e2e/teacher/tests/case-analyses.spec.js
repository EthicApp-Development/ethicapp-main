// Characterization tests of the case view's analysis tabs (#651, #1039,
// #1040, epic #647): one tab per analysis chosen for the case, after the
// material and before the rights, each with its status; the panel's
// processing, ready and failed states; the views of case evaluation,
// evidence inventory and topic listing; a generation that finishes while
// the page polls; "Add analysis" and "Remove analysis". Written against the
// AngularJS view (`/home#!/cases/:id`) for epic #1504; the React tabs of
// sub-issue 05 (#1605), mounted by the view of sub-issue 06 (#1606), are to
// pass them with only support/case-view.js changed.
//
// The stack runs no AI Additions, so the analyses requests are answered by
// support/case-analyses.js, shaped as ethicapp answers them.
import { test, expect } from "../support/fixtures.js";
import * as api from "../support/case-api.js";
import { uniqueTitle } from "../support/activity-data.js";
import { TeacherCaseView } from "../support/case-view.js";
import {
    CASE_ANALYSIS_SERVICES as SERVICES, analysis, analysisLabel, analysisTitle,
    routeCaseAnalyses,
} from "../support/case-analyses.js";

// The page polls the analyses every 5 s while a generation is in flight.
const POLL_TIMEOUT = 15_000;

test.describe("case analysis tabs", () => {
    test("each analysis has a tab with its status, before the rights", async ({
        page, t, appLocale, teacherApi,
    }, testInfo) => {
        const caseId = await api.createCase(teacherApi, uniqueTitle(testInfo, "analysis tabs"));
        await routeCaseAnalyses(page, caseId, {
            analyses: [
                analysis(SERVICES.evaluation),
                analysis(SERVICES.evidenceInventory),
                analysis(SERVICES.topicListing),
                analysis(SERVICES.mock, { status: "processing" }),
            ],
            services: Object.values(SERVICES),
        });
        const title = service => analysisTitle(service, appLocale);

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await view.expectTabs([
            t("case_analysis_tab_case_text"),
            title(SERVICES.evaluation),
            title(SERVICES.evidenceInventory),
            title(SERVICES.topicListing),
            title(SERVICES.mock),
            t("case_view_tab_rights"),
        ]);
        await view.expectAnalysisStatus(title(SERVICES.evaluation), "case_analysis_status_ready");
        await view.expectAnalysisStatus(title(SERVICES.mock), "case_analysis_status_processing");
        // Every service is chosen already: nothing to add.
        await expect(view.addAnalysisButton).toBeHidden();
    });

    test("a ready case evaluation shows its summary, recommendations and issues", async ({
        page, t, appLocale, teacherApi,
    }, testInfo) => {
        const caseId = await api.createCase(teacherApi, uniqueTitle(testInfo, "evaluation"));
        await routeCaseAnalyses(page, caseId, { analyses: [analysis(SERVICES.evaluation)] });

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await view.selectTab(view.analysisTab(analysisTitle(SERVICES.evaluation, appLocale)));
        await expect(view.panel).toContainText(t("case_analysis_status_ready"));
        await expect(view.panelHeading(t("case_evaluation_summary_title"))).toBeVisible();
        await expect(view.panel).toContainText("The case presents a clear dilemma");
        await expect(view.panelHeading(t("case_evaluation_recommendations_title"))).toBeVisible();
        await expect(view.panel).toContainText("Give the nurse's colleague a voice of her own.");
        await expect(view.panelHeading(t("case_evaluation_issues_title"))).toBeVisible();
        await expect(view.panel).toContainText("The decision is resolved too early.");
    });

    test("a ready evidence inventory shows its facts and exclusions", async ({
        page, t, appLocale, teacherApi,
    }, testInfo) => {
        const caseId = await api.createCase(teacherApi, uniqueTitle(testInfo, "inventory"));
        await routeCaseAnalyses(page, caseId, { analyses: [analysis(SERVICES.evidenceInventory)] });

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await view.selectTab(
            view.analysisTab(analysisTitle(SERVICES.evidenceInventory, appLocale)));
        await expect(view.panel)
            .toContainText(t("case_evidence_inventory_counts", { facts: 1, exclusions: 1 }));
        await expect(view.panelHeading(t("case_evidence_inventory_facts"))).toBeVisible();
        await expect(view.panel).toContainText("The case takes place in a public hospital ward.");
        await expect(view.panelHeading(t("case_evidence_inventory_exclusions"))).toBeVisible();
        await expect(view.panel).toContainText("The nurse's salary.");
    });

    test("a ready topic listing shows its topics", async ({
        page, t, appLocale, teacherApi,
    }, testInfo) => {
        const caseId = await api.createCase(teacherApi, uniqueTitle(testInfo, "topics"));
        await routeCaseAnalyses(page, caseId, { analyses: [analysis(SERVICES.topicListing)] });

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await view.selectTab(view.analysisTab(analysisTitle(SERVICES.topicListing, appLocale)));
        await expect(view.panel).toContainText(t("case_topic_listing_count_other", { count: 2 }));
        const topics = view.panel.getByRole("listitem");
        await expect(topics).toHaveCount(2);
        await expect(topics.nth(0)).toContainText("Informed consent");
        await expect(topics.nth(1)).toContainText("Loyalty to colleagues");
    });

    test("a failed analysis says why", async ({ page, t, appLocale, teacherApi }, testInfo) => {
        const caseId = await api.createCase(teacherApi, uniqueTitle(testInfo, "failed"));
        await routeCaseAnalyses(page, caseId, {
            analyses: [analysis(SERVICES.evaluation, { status: "failed", errorCode: "timeout" })],
        });
        const title = analysisTitle(SERVICES.evaluation, appLocale);

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await view.expectAnalysisStatus(title, "case_analysis_status_failed");
        await view.selectTab(view.analysisTab(title));
        await expect(view.panel).toContainText(t("case_analysis_failed_message"));
        await expect(view.panel).toContainText(t("case_analysis_error_timeout"));
    });

    test("an analysis being generated shows when it is ready", async ({
        page, t, appLocale, teacherApi,
    }, testInfo) => {
        const caseId = await api.createCase(teacherApi, uniqueTitle(testInfo, "processing"));
        const stub = await routeCaseAnalyses(page, caseId, {
            analyses: [analysis(SERVICES.topicListing, { status: "processing" })],
        });
        const title = analysisTitle(SERVICES.topicListing, appLocale);

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await view.selectTab(view.analysisTab(title));
        await expect(view.panel).toContainText(t("case_analysis_pending_message"));

        stub.finish(SERVICES.topicListing);
        await expect(view.panel).toContainText("Informed consent", { timeout: POLL_TIMEOUT });
        await view.expectAnalysisStatus(title, "case_analysis_status_ready");
        await expect(view.panel).not.toContainText(t("case_analysis_pending_message"));
    });
});

test.describe("adding and removing case analyses", () => {
    test("Add analysis offers the services not chosen yet and opens the new tab", async ({
        page, t, appLocale, teacherApi,
    }, testInfo) => {
        const caseId = await api.createCase(teacherApi, uniqueTitle(testInfo, "add analysis"));
        const stub = await routeCaseAnalyses(page, caseId, {
            analyses: [analysis(SERVICES.evaluation)],
            services: [SERVICES.evaluation, SERVICES.topicListing],
        });
        const title = analysisTitle(SERVICES.topicListing, appLocale);

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await view.addAnalysisButton.click();
        const dialog = view.addAnalysisDialog;
        await expect(dialog.getByRole("checkbox")).toHaveCount(1);
        await expect(dialog.getByRole("checkbox"))
            .toHaveAccessibleName(
                new RegExp(`^${analysisLabel(SERVICES.topicListing, appLocale)}`));
        await dialog.getByRole("button", { name: t("cancel"), exact: true }).last().click();
        await expect(dialog).toBeHidden();

        await view.addAnalyses([analysisLabel(SERVICES.topicListing, appLocale)]);
        expect(stub.requests).toContain(`POST /cases/${caseId}/analyses`);
        await expect(view.analysisTab(title)).toHaveAttribute("aria-selected", "true");
        await view.expectAnalysisStatus(title, "case_analysis_status_requested");
        await expect(view.panel).toContainText(t("case_analysis_pending_message"));
        await expect(view.addAnalysisButton).toBeHidden();

        stub.finish(SERVICES.topicListing);
        await expect(view.panel).toContainText("Informed consent", { timeout: POLL_TIMEOUT });
    });

    test("Remove analysis asks first, removes the tab and says so", async ({
        page, t, appLocale, teacherApi,
    }, testInfo) => {
        const caseId = await api.createCase(teacherApi, uniqueTitle(testInfo, "remove analysis"));
        const stub = await routeCaseAnalyses(page, caseId, {
            analyses: [analysis(SERVICES.evaluation)],
            services: [SERVICES.evaluation],
        });
        const title = analysisTitle(SERVICES.evaluation, appLocale);

        const view = new TeacherCaseView(page, t);
        await view.open(caseId);
        await expect(view.addAnalysisButton).toBeHidden();
        await view.selectTab(view.analysisTab(title));
        await view.removeAnalysis(title);
        expect(stub.requests)
            .toContain(`DELETE /cases/${caseId}/analyses/${SERVICES.evaluation.id}`);
        await expect(view.analysisTab(title)).toHaveCount(0);
        await expect(view.caseTextTab).toHaveAttribute("aria-selected", "true");
        await expect(view.message(t("case_analysis_remove_notice", { title }))).toBeVisible();
        // The service can be added again.
        await expect(view.addAnalysisButton).toBeVisible();
    });
});
