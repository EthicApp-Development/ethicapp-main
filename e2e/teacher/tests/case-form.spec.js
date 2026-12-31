// Characterization tests of the case forms: creating a case with its PDF,
// tags, authors, language, visibility, license and rights; the validation
// messages; the publication dialog; YouTube videos and Google documents
// through their previews, their order and the limit; the AI analysis
// options at creation; editing a case, the lock on a case an activity used,
// and replacing the PDF. Written against the AngularJS forms for epic #1504
// (#1601), they run against the React pages `/teacher/cases/new` and
// `/teacher/cases/:id/edit` since #1608, with support/case-form.js changed
// and with what the prototype's decisions (#1603, docs/design/case-editor/)
// change: no "includes videos/documents" checkboxes, creating lands on the
// new case's view, and a case an activity used keeps its sharing editable.
//
// YouTube and Google are never reached: their support, their previews and
// the saves that carry videos or documents are answered by
// support/case-routes.js. Every other save is the server's.
import { test, expect } from "../support/fixtures.js";
import * as api from "../support/case-api.js";
import { uniqueTitle } from "../support/activity-data.js";
import { TeacherCaseForm } from "../support/case-form.js";
import { TeacherCaseView } from "../support/case-view.js";
import {
    CASE_ANALYSIS_SERVICES as SERVICES, analysisLabel, routeCaseAnalysisServices,
} from "../support/case-analyses.js";
import {
    caseVideo, documentPreview, googleDocumentId, googleDocumentOpeningUrl, googleDocumentUrl,
    routeCaseMaterial,
    routeDocumentPreviews, routeMaterialSupport, routeVideoPreviews, stubCaseSaves,
    videoPreview, youtubeId, youtubeUrl,
} from "../support/case-routes.js";

// The stack's catalogs, as the form lists them.
async function catalog(teacherApi, path) {
    return (await (await teacherApi.get(path)).json()).result;
}

async function languageName(teacherApi, code) {
    const languages = await catalog(teacherApi, "/languages");
    return languages.find(language => language.code === code).native_name;
}

async function licenseName(teacherApi, code) {
    return (await catalog(teacherApi, "/licenses")).find(license => license.code === code).name;
}

// A tag of the seeded taxonomy, in the project's locale.
async function caseTag(teacherApi, appLocale, query) {
    const tags = await catalog(teacherApi,
        `/tags/search?q=${encodeURIComponent(query)}&scope=case&locale=${appLocale}`);
    return tags[0];
}

// The newest case of the teacher's titled `title`, once the server has it.
async function storedCase(teacherApi, title) {
    await expect.poll(async () => (await api.casesTitled(teacherApi, title)).length)
        .toBeGreaterThan(0);
    const [found] = await api.casesTitled(teacherApi, title);
    return api.getCase(teacherApi, found.id);
}

// Fills what a new case needs: its title, one author and its PDF.
async function fillRequired(form, title) {
    await form.field("title").fill(title);
    await form.fillAuthor(0, {
        firstname: "Ada", lastname: "Lovelace", email: "ada.lovelace@example.com",
    });
    await form.choosePdf(api.pdfFile());
}

test.describe("creating a case", () => {
    test("stores its PDF, tags, authors, language, visibility, license and rights", async ({
        page, t, appLocale, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "create");
        const tag = await caseTag(teacherApi, appLocale, "priva");
        const english = await languageName(teacherApi, "en_US");
        const allRightsReserved = await licenseName(teacherApi, "ALL_RIGHTS_RESERVED");
        const form = new TeacherCaseForm(page, t);

        await form.openNew();
        await expect(await form.chosen("visibility")).toBe(t("visibility_private"));
        await expect(await form.chosen("rightsStatus")).toBe(t("rights_status_own_work"));

        await form.field("title").fill(title);
        await form.addTag(tag.label);
        await form.fillAuthor(0, {
            firstname: "Ada", lastname: "Lovelace", email: "ada.lovelace@example.com",
        });
        await form.addAuthorButton.click();
        await form.fillAuthor(1, {
            firstname: "Charles", lastname: "Babbage", email: "charles.babbage@example.com",
        });
        await form.choose("language", english);
        await form.choose("visibility", t("visibility_public"));
        await form.choose("rightsStatus", t("rights_status_used_with_permission"));
        await form.choose("license", allRightsReserved);
        await form.field("attributionText").fill("Shared by the authors for teaching.");
        await form.field("permissionStatement").fill("Used with the authors' written permission.");
        await form.choosePdf(api.pdfFile(2));

        // A public case asks first.
        await form.save();
        await form.confirmPublication();

        // Creating lands on the new case's view (#1608).
        const stored = await storedCase(teacherApi, title);
        await new TeacherCaseView(page, t).expectViewOf(stored.id, title);
        expect(stored).toMatchObject({
            title,
            visibility:          "public",
            languageCode:        "en_US",
            licenseCode:         "ALL_RIGHTS_RESERVED",
            rightsStatus:        "used_with_permission",
            attributionText:     "Shared by the authors for teaching.",
            permissionStatement: "Used with the authors' written permission.",
        });
        const authors = stored.authors.map(author =>
            [author.authorFirstname, author.authorLastname, author.authorEmail]);
        expect(authors).toEqual([
            ["Ada", "Lovelace", "ada.lovelace@example.com"],
            ["Charles", "Babbage", "charles.babbage@example.com"],
        ]);
        expect(stored.tags.map(storedTag => storedTag.id)).toEqual([tag.id]);
        const processing = await api.waitForRenderedPages(teacherApi, stored.id, { pageCount: 2 });
        expect(processing.pageCount).toBe(2);
    });

    // AngularJS returned to the Cases page after creating a case; the React
    // page opens the new case's view (decision of 2026-12-31, #1608).
    test("after creating a case, the teacher lands on its view", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "create lands");
        const form = new TeacherCaseForm(page, t);
        await form.openNew();
        await fillRequired(form, title);
        await form.save();
        const stored = await storedCase(teacherApi, title);
        await new TeacherCaseView(page, t).expectViewOf(stored.id, title);
    });

    test("names each missing or wrong field and sends nothing", async ({ page, t }) => {
        const saves = [];
        page.on("request", request => {
            if (request.method() === "POST" && new URL(request.url()).pathname === "/cases") {
                saves.push(request);
            }
        });
        const required = t("ethical_cases_validation_required");
        const form = new TeacherCaseForm(page, t);

        await form.openNew();
        await form.save();
        await expect(form.fieldMessage("title", required)).toBeVisible();
        for (const name of ["firstname", "lastname", "email"]) {
            await expect(form.authorMessage(0, name, required)).toBeVisible();
        }
        await expect(form.fieldMessage("pdf", t("ethical_cases_validation_pdf_required")))
            .toBeVisible();

        await form.field("title").fill("A title");
        await expect(form.fieldMessage("title", required)).toHaveCount(0);
        await form.fillAuthor(0, {
            firstname: "Ada", lastname: "Lovelace", email: "ada@localhost",
        });
        const invalidEmail = t("ethical_cases_validation_email");
        await expect(form.authorMessage(0, "email", invalidEmail)).toBeVisible();
        await expect(form.authorMessage(0, "email", required)).toHaveCount(0);

        // Two authors with one email.
        await form.fillAuthor(0, { email: "same@example.com" });
        await form.addAuthorButton.click();
        await form.fillAuthor(1, {
            firstname: "Charles", lastname: "Babbage", email: "SAME@example.com",
        });
        await form.choosePdf(api.pdfFile());
        await form.save();
        const duplicate = t("ethical_cases_validation_duplicate_author_email");
        await expect(form.authorMessage(1, "email", duplicate)).toBeVisible();

        // Removing the second author clears it.
        await form.removeAuthorButton(1).click();
        await expect(form.authorField(1, "email")).toHaveCount(0);
        await expect(form.authorMessage(0, "email", duplicate)).toHaveCount(0);
        expect(saves).toEqual([]);
    });

    // AngularJS's own email check emptied the model of an address without
    // "@", so its form called a filled email field missing instead of
    // invalid (`case-author-editor`). The React form (#1607) calls it invalid.
    test("an email without @ is called invalid, not missing", async ({ page, t }) => {
        const form = new TeacherCaseForm(page, t);
        await form.openNew();
        await form.fillAuthor(0, { firstname: "Ada", lastname: "Lovelace", email: "not an email" });
        await form.save();
        await expect(form.authorMessage(0, "email", t("ethical_cases_validation_email")))
            .toBeVisible();
        await expect(form.authorMessage(0, "email", t("ethical_cases_validation_required")))
            .toHaveCount(0);
    });

    // The AngularJS tag selector showed a search's results only at the next
    // digest, so the last letters typed showed no suggestion, or an earlier
    // search's. The React TagSelector (#1607) shows them as they come.
    test("typing a tag's first letters suggests it", async ({
        page, t, appLocale, teacherApi,
    }) => {
        const tag = await caseTag(teacherApi, appLocale, "priva");
        const form = new TeacherCaseForm(page, t);
        await form.openNew();
        await form.searchTag(tag.label.slice(0, 5));
        await expect(form.tagSuggestion(tag.label).first()).toBeVisible();
    });

    test("cancelling the publication dialog keeps the form and saves nothing", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "publication");
        const form = new TeacherCaseForm(page, t);
        await form.openNew();
        await fillRequired(form, title);
        await form.choose("visibility", t("visibility_public"));

        await form.save();
        await expect(form.publicationDialog).toContainText(t("case_publication_notice_body"));
        await form.cancelPublication();
        expect(form.isOpen()).toBe(true);
        expect(await api.casesTitled(teacherApi, title)).toEqual([]);

        // A private case is saved without asking, and its view opens.
        await form.choose("visibility", t("visibility_private"));
        await form.save();
        const stored = await storedCase(teacherApi, title);
        expect(stored.visibility).toBe("private");
        await new TeacherCaseView(page, t).expectViewOf(stored.id, title);
    });

    test("offers the AI analyses to run, and requires one once turned on", async ({
        page, t, appLocale,
    }, testInfo) => {
        await routeCaseAnalysisServices(page, [SERVICES.evaluation, SERVICES.topicListing]);
        const saves = await stubCaseSaves(page);
        const title = uniqueTitle(testInfo, "analyses");
        const form = new TeacherCaseForm(page, t);

        await form.openNew();
        await fillRequired(form, title);
        await expect(form.analysisSwitch).not.toBeChecked();
        const option = service => form.analysisOption(analysisLabel(service, appLocale));
        await expect(option(SERVICES.evaluation)).toBeHidden();
        await form.analysisSwitch.check();
        await expect(option(SERVICES.evaluation)).toBeVisible();
        await expect(option(SERVICES.topicListing)).toBeVisible();

        await form.save();
        await expect(form.analysisSection).toContainText(t("case_analysis_validation_select_tool"));
        expect(saves).toEqual([]);

        await form.analysisOption(analysisLabel(SERVICES.topicListing, appLocale)).check();
        await form.save();
        await expect.poll(() => saves.length).toBe(1);
        expect(JSON.parse(saves[0].fields.analysisServiceIds)).toEqual([SERVICES.topicListing.id]);
        expect(saves[0].fields.pdf).toMatchObject({ contentType: "application/pdf" });
    });

    test("does not offer AI analyses when no service can analyse cases", async ({ page, t }) => {
        await routeCaseAnalysisServices(page, []);
        const form = new TeacherCaseForm(page, t);
        await form.openNew();
        await expect(form.analysisSection).toHaveCount(0);
    });
});

test.describe("case videos and documents", () => {
    test("a YouTube video is previewed before it joins the list, which keeps its order", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const caseId = await api.createCase(teacherApi, uniqueTitle(testInfo, "videos"));
        const first = videoPreview(youtubeId(1), { title: "First video", durationSeconds: 125 });
        const second = videoPreview(youtubeId(2), { title: "Second video" });
        await routeMaterialSupport(page);
        const previewed = await routeVideoPreviews(page, {
            [youtubeUrl(youtubeId(1))]: first,
            [youtubeUrl(youtubeId(2))]: second,
            [youtubeUrl(youtubeId(3))]: { error: "not_found" },
        });
        const saves = await stubCaseSaves(page);
        const form = new TeacherCaseForm(page, t);
        const videos = form.videos;

        await form.openEdit(caseId);
        await videos.show();
        await expect(videos.message(t("case_videos_empty"))).toBeVisible();

        // A URL that is not a YouTube video's is refused without asking YouTube.
        await videos.requestPreview("https://example.com/watch?v=nothing");
        await expect(videos.message(t("case_videos_error_invalid_url"))).toBeVisible();
        expect(previewed).toEqual([]);

        // A video YouTube does not know.
        await videos.requestPreview(youtubeUrl(youtubeId(3)));
        await expect(videos.message(t("case_videos_error_not_found"))).toBeVisible();

        // The preview shows the video's details; Discard drops it.
        await videos.requestPreview(youtubeUrl(youtubeId(1)));
        await expect(videos.preview).toContainText("First video");
        await expect(videos.preview).toContainText("E2E Channel");
        await expect(videos.preview).toContainText("2:05");
        await videos.discardPreview();
        await expect(videos.items).toHaveCount(0);

        await videos.add(youtubeUrl(youtubeId(1)), "First video");
        await videos.add(youtubeUrl(youtubeId(2)), "Second video");
        await videos.expectItems(["First video", "Second video"]);

        // The same video twice is refused.
        await videos.requestPreview(youtubeUrl(youtubeId(1)));
        await expect(videos.message(t("case_videos_error_duplicate"))).toBeVisible();

        await videos.moveUp("Second video");
        await videos.expectItems(["Second video", "First video"]);
        await videos.moveDown("Second video");
        await videos.expectItems(["First video", "Second video"]);
        await videos.moveDown("First video");
        await videos.expectItems(["Second video", "First video"]);

        await form.save();
        await expect.poll(() => saves.length).toBe(1);
        expect(saves[0].method).toBe("PATCH");
        expect(JSON.parse(saves[0].fields.videos)).toEqual([youtubeId(2), youtubeId(1)]);
        // The form takes the saved list as its new starting point.
        await expect(form.message(t("ethical_cases_update_success")).first()).toBeVisible();

        await videos.remove("Second video");
        await videos.expectItems(["First video"]);
        await form.save();
        await expect.poll(() => saves.length).toBe(2);
        expect(JSON.parse(saves[1].fields.videos)).toEqual([youtubeId(1)]);
    });

    test("a case holds at most 50 videos", async ({ page, t, teacherApi }, testInfo) => {
        const caseId = await api.createCase(teacherApi, uniqueTitle(testInfo, "video limit"));
        await routeMaterialSupport(page);
        await routeCaseMaterial(page, caseId, {
            videos: Array.from({ length: 50 }, (_, index) =>
                caseVideo(youtubeId(index + 1), index + 1, { title: `Video ${index + 1}` })),
        });
        const form = new TeacherCaseForm(page, t);
        const videos = form.videos;

        await form.openEdit(caseId);
        await expect(videos.items).toHaveCount(50);
        await expect(videos.message(t("case_videos_limit_reached", { max: 50 }))).toBeVisible();
        await expect(videos.addButton).toBeDisabled();
    });

    test("a Google document is previewed before it joins the list", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const caseId = await api.createCase(teacherApi, uniqueTitle(testInfo, "documents"));
        const documentName = "Interview transcript";
        await routeMaterialSupport(page);
        await routeDocumentPreviews(page, {
            [googleDocumentUrl(googleDocumentId(1))]:
                documentPreview(googleDocumentId(1), { name: documentName }),
        });
        const saves = await stubCaseSaves(page);
        const form = new TeacherCaseForm(page, t);
        const documents = form.documents;

        await form.openEdit(caseId);
        await documents.show();
        await expect(documents.message(t("case_documents_empty"))).toBeVisible();
        await documents.requestPreview("https://example.com/document/d/nothing");
        await expect(documents.message(t("case_documents_error_invalid_url"))).toBeVisible();

        await documents.add(googleDocumentUrl(googleDocumentId(1)), documentName);
        await documents.expectItems([documentName]);
        await form.save();
        await expect.poll(() => saves.length).toBe(1);
        // The document is sent by the URL that opens it.
        expect(JSON.parse(saves[0].fields.documents))
            .toEqual([googleDocumentOpeningUrl(googleDocumentId(1))]);
    });

    test("without YouTube or Google support, videos and documents cannot be added", async ({
        page, t,
    }) => {
        await routeMaterialSupport(page, { videos: false, documents: false });
        const form = new TeacherCaseForm(page, t);
        await form.openNew();
        // No checkbox to turn them on any more (#1603): no URL field.
        await expect(form.videos.message(t("case_videos_not_configured"))).toBeVisible();
        await expect(form.videos.urlField).toHaveCount(0);
        await expect(form.documents.message(t("case_documents_not_configured"))).toBeVisible();
        await expect(form.documents.urlField).toHaveCount(0);
    });
});

test.describe("editing a case", () => {
    test("shows the stored case and saves its changes", async ({
        page, t, appLocale, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "edit");
        const tag = await caseTag(teacherApi, appLocale, "priva");
        const caseId = await api.createCase(teacherApi, title, { tagIds: [tag.id] });
        // The case's tags as the server names them.
        const [storedTag] = (await api.getCase(teacherApi, caseId)).tags;
        const form = new TeacherCaseForm(page, t);

        await form.openEdit(caseId);
        await expect(form.field("title")).toHaveValue(title);
        await expect(form.selectedTag(storedTag.label)).toBeVisible();
        await expect(form.authorField(0, "firstname"))
            .toHaveValue(api.SUITE_AUTHOR.authorFirstname);
        await expect(form.authorField(0, "email")).toHaveValue(api.SUITE_AUTHOR.authorEmail);
        expect(await form.chosen("language")).toBe(await languageName(teacherApi, "es_CL"));
        expect(await form.chosen("license")).toBe(await licenseName(teacherApi, "CC-BY-4.0"));
        expect(await form.chosen("visibility")).toBe(t("visibility_private"));
        await expect(form.currentPdfLink)
            .toHaveAttribute("href", `/uploads/cases/${caseId}/case.pdf`);
        // Editing never offers the AI analyses.
        await expect(form.analysisSection).toHaveCount(0);

        await form.field("title").fill(`${title} edited`);
        await form.field("attributionText").fill("Edited in the browser suite.");
        await form.save();
        await expect(form.message(t("ethical_cases_update_success"))).toBeVisible();
        await expect.poll(async () => (await api.getCase(teacherApi, caseId)).title)
            .toBe(`${title} edited`);
        expect((await api.getCase(teacherApi, caseId)).attributionText)
            .toBe("Edited in the browser suite.");
    });

    // After saving, the teacher keeps editing: the page stays on the form and
    // says the case was updated (`CasesController.updateCase`; decision of
    // 2026-12-31 in epic #1504, kept by sub-issue 08, #1608).
    test("after saving changes, the teacher stays on the form with a notice", async ({
        page, t, teacherApi,
    }, testInfo) => {
        const title = uniqueTitle(testInfo, "edit stays");
        const caseId = await api.createCase(teacherApi, title);
        const form = new TeacherCaseForm(page, t);
        await form.openEdit(caseId);
        await form.field("title").fill(`${title} edited`);
        await form.save();
        await expect(form.message(t("ethical_cases_update_success"))).toBeVisible();
        await form.expectEditing(caseId);
        await expect(form.field("title")).toHaveValue(`${title} edited`);
    });

    test("replacing the PDF renders the new one", async ({ page, t, teacherApi }, testInfo) => {
        const title = uniqueTitle(testInfo, "replace pdf");
        const caseId = await api.createCase(teacherApi, title);
        await api.waitForRenderedPages(teacherApi, caseId, { pageCount: 1 });
        const form = new TeacherCaseForm(page, t);

        await form.openEdit(caseId);
        await form.choosePdf(api.pdfFile(3, "replacement.pdf"));
        await form.save();
        await expect(form.message(t("ethical_cases_update_success"))).toBeVisible();
        const processing = await api.waitForRenderedPages(teacherApi, caseId, { pageCount: 3 });
        expect(processing.pageCount).toBe(3);
    });

    // The lock covers the content, the material and the authors, which show
    // as text; the sharing stays editable and is saved through
    // PATCH /cases/:id/sharing (epic #1008; decision of 2026-12-31, #1603).
    test("a case an activity used is locked", async ({ page, t, teacherApi }, testInfo) => {
        const title = uniqueTitle(testInfo, "locked");
        const caseId = await api.createCase(teacherApi, title);
        await api.useCaseInLaunchedActivity(teacherApi, caseId, `${title} design`);
        const saves = [];
        page.on("request", request => {
            const { pathname } = new URL(request.url());
            if (request.method() === "PATCH" && pathname.startsWith(`/cases/${caseId}`)) {
                saves.push(pathname);
            }
        });
        const form = new TeacherCaseForm(page, t);

        await form.openEdit(caseId);
        await expect(form.lockedNote).toBeVisible();
        await expect(form.field("title")).toHaveCount(0);
        await expect(form.main.getByText(title, { exact: true }).first()).toBeVisible();
        await expect(form.authorField(0, "email")).toHaveCount(0);
        await expect(form.main.getByText(api.SUITE_AUTHOR.authorEmail, { exact: false }))
            .toBeVisible();
        await expect(form.field("pdf")).toHaveCount(0);
        await expect(form.field("language")).toHaveCount(0);
        await expect(form.videos.urlField).toHaveCount(0);
        await expect(form.documents.urlField).toHaveCount(0);
        await expect(form.tagSearch).toHaveCount(0);

        await expect(form.field("visibility")).toBeEnabled();
        await expect(form.field("license")).toBeEnabled();
        await expect(form.field("rightsStatus")).toBeEnabled();
        await form.field("attributionText").fill("Shared again by the suite.");
        await form.save();
        await expect(form.message(t("ethical_cases_update_success"))).toBeVisible();
        expect(saves).toEqual([`/cases/${caseId}/sharing`]);
        expect((await api.getCase(teacherApi, caseId)).attributionText)
            .toBe("Shared again by the suite.");
    });
});
