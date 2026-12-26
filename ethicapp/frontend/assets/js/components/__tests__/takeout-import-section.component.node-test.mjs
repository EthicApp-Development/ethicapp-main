// "Import my data" on the profile page (#1466, epic #1460): the section's
// controller with a fake TakeoutService and a fake $timeout, through the
// check before upload, the upload's progress and refusals, the processing
// progress and its polling, a failure and a summary.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { setImmediate } from "node:timers";
import { URL } from "node:url";

import takeoutImportSectionComponent from "../takeout-import-section.component.js";
import { TAKEOUT_POLL_INTERVAL_MS } from "../../helpers/takeout.js";

const TakeoutImportSectionController = takeoutImportSectionComponent.controller.at(-1);
const TEMPLATE_URL = "/assets/static/views/teacher/fragments/takeout-import-section.template.html";
const template = readFileSync(new URL(
    "../../../static/views/teacher/fragments/takeout-import-section.template.html",
    import.meta.url), "utf8");
const profile = readFileSync(new URL("../../../static/views/teacher/profile.html", import.meta.url),
    "utf8");

const MAX_BYTES = 104_857_600;

const flush = () => new Promise(resolve => setImmediate(resolve));

function fakeTimeout() {
    const timers = new Set();
    const $timeout = (callback, delay) => {
        const timer = { callback, delay };
        timers.add(timer);
        return timer;
    };
    $timeout.cancel = timer => timers.delete(timer);
    const fire = () => {
        const [timer] = timers;
        timers.delete(timer);
        timer.callback();
    };
    return { $timeout, timers, fire };
}

function importOf(overrides = {}) {
    return {
        id:             "8a4f",
        status:         "uploaded",
        stage:          null,
        processedItems: 0,
        totalItems:     null,
        errorCode:      null,
        errorEntryPath: null,
        sizeBytes:      2048,
        uploadedAt:     "2026-12-26T12:00:00.000Z",
        finishedAt:     null,
        summary:        null,
        ...overrides,
    };
}

const latest = (item, maxBytes = MAX_BYTES) => ({ import: item, maxBytes });

const zip = (size = 2048, name = "takeout.zip") => ({ name, size });

// `latest` are the answers of getLatestImport in order (the last one
// repeats); an Error or a rejection object is thrown. `upload` answers
// uploadImport likewise; `progress` are the events it reports first.
function createSection({ answers = [latest(null)], upload = [], progress = [], language = "en_US" } = {}) {
    const latestResults = [...answers];
    const uploadResults = [...upload];
    const calls = { getLatestImport: 0, uploadImport: [] };
    const next = (results) => {
        const result = results.length > 1 ? results.shift() : results[0];
        if (result instanceof Error || result?.status !== undefined && !result.id) {
            throw result;
        }
        return result;
    };
    const service = {
        getLatestImport: async () => {
            calls.getLatestImport += 1;
            return next(latestResults);
        },
        uploadImport: async (file, { onProgress } = {}) => {
            calls.uploadImport.push(file);
            for (const event of progress) {
                onProgress(event);
            }
            return next(uploadResults);
        },
    };
    const { $timeout, timers, fire } = fakeTimeout();
    const $scope = { $applyAsync() {} };
    const $translate = { use: () => language };
    const vm = new TakeoutImportSectionController($scope, $timeout, $translate, service);
    return { vm, calls, timers, fire };
}

async function init(section) {
    section.vm.$onInit();
    await flush();
    return section;
}

describe("takeout import section component", () => {
    it("is a component with its own controller and the profile fragment", () => {
        assert.equal(takeoutImportSectionComponent.templateUrl, TEMPLATE_URL);
        assert.deepEqual(takeoutImportSectionComponent.controller.slice(0, -1),
            ["$scope", "$timeout", "$translate", "TakeoutService"]);
        assert.equal(takeoutImportSectionComponent.bindings, undefined);
    });

    it("sits on the profile page after the export section", () => {
        const exportAt = profile.indexOf("<takeout-section></takeout-section>");
        const importAt = profile.indexOf("<takeout-import-section></takeout-import-section>");
        assert.ok(exportAt > 0);
        assert.ok(importAt > exportAt);
    });

    it("uses small default buttons, a live status and text bindings for titles", () => {
        const actions = template.match(/<(?:button|a) [^>]*class="btn[^"]*"/gu);
        assert.ok(actions.length >= 3);
        for (const action of actions) {
            assert.match(action, /class="btn btn-default btn-sm"/u);
        }
        assert.match(template, /role="status" aria-live="polite"/u);
        assert.doesNotMatch(template, /ng-bind-html/u);
        assert.doesNotMatch(template, /\{\{\s*row\.title/u);
        assert.match(template, /ngf-select="\$ctrl\.onFileSelected\(\$file\)"/u);
    });

    it("puts no period after a date, in either locale", () => {
        for (const binding of ["uploadedAtText", "finishedAtText"]) {
            const after = new RegExp(`ng-bind="\\$ctrl\\.${binding}\\(\\)"></span>([^<]*)`, "u");
            const [, text] = template.match(after);
            assert.doesNotMatch(text, /\./u, `the text after ${binding}`);
        }
        for (const language of ["es_CL", "en_US"]) {
            const strings = JSON.parse(readFileSync(new URL(
                `../../../locales/${language}.json`, import.meta.url), "utf8"));
            for (const key of ["takeout_import_uploaded_on", "takeout_import_finished_on"]) {
                assert.match(strings[key], /:$/u, `${language} ${key}`);
            }
        }
    });
});

describe("takeout import section without an import", () => {
    it("offers the upload with the limit and does not poll", async () => {
        const { vm, calls, timers } = await init(createSection());

        assert.equal(calls.getLatestImport, 1);
        assert.equal(vm.loading, false);
        assert.equal(vm.state(), "none");
        assert.equal(vm.maxBytes, MAX_BYTES);
        assert.equal(vm.canChooseFile(), true);
        assert.equal(vm.canUpload(), false, "no file chosen yet");
        assert.deepEqual(vm.sizeValues(), { maxSize: "104.9 MB", size: "" });
        assert.equal(timers.size, 0);
    });

    it("shows the limit in Spanish for a Spanish UI", async () => {
        const { vm } = await init(createSection({ language: "es_CL" }));
        assert.equal(vm.sizeValues().maxSize, "104,9 MB");
    });

    it("offers to read the status again when it could not", async () => {
        const { vm, calls } = await init(createSection({ answers: [new Error("down"), latest(null)] }));

        assert.equal(vm.loadFailed, true);
        assert.equal(vm.canChooseFile(), false);

        await vm.load();
        assert.equal(calls.getLatestImport, 2);
        assert.equal(vm.loadFailed, false);
        assert.equal(vm.canChooseFile(), true);
    });

    it("adds nothing when the session expired: the interceptor handles it", async () => {
        const expired = { status: 401, data: { status: "expired" }, config: { url: "/takeout/imports/latest" } };
        const { vm, timers } = await init(createSection({ answers: [expired] }));

        assert.equal(vm.sessionExpired, true);
        assert.equal(vm.loadFailed, false);
        assert.equal(vm.canChooseFile(), false);
        assert.equal(timers.size, 0);
    });
});

describe("takeout import section file check", () => {
    it("refuses a file over the limit before uploading it, naming both sizes", async () => {
        const { vm, calls } = await init(createSection());

        vm.onFileSelected(zip(MAX_BYTES + 1));
        assert.equal(vm.fileProblemKey(), "takeout_import_file_too_large");
        assert.equal(vm.canUpload(), false);
        assert.deepEqual(vm.sizeValues(), { maxSize: "104.9 MB", size: "104.9 MB" });

        await vm.upload();
        assert.equal(calls.uploadImport.length, 0);
    });

    it("refuses a file that is not a .zip", async () => {
        const { vm } = await init(createSection());

        vm.onFileSelected(zip(10, "notes.pdf"));
        assert.equal(vm.fileProblemKey(), "takeout_import_file_not_zip");
        assert.equal(vm.canUpload(), false);

        vm.onFileSelected(zip(10));
        assert.equal(vm.fileProblemKey(), null);
        assert.equal(vm.canUpload(), true);
        assert.equal(vm.selectedSizeText(), "10 bytes");
    });
});

describe("takeout import section upload", () => {
    it("shows the upload's progress, then follows the import it recorded", async () => {
        const section = await init(createSection({
            answers:  [latest(null), latest(importOf({ status: "processing", stage: "cases",
                processedItems: 1, totalItems: 4 }))],
            upload:   [importOf()],
            progress: [{ loaded: 512, total: 2048, lengthComputable: true }],
        }));
        const { vm, calls, timers, fire } = section;
        const file = zip();
        vm.onFileSelected(file);

        const uploading = vm.upload();
        assert.equal(vm.uploading, true);
        assert.equal(vm.canChooseFile(), false);
        assert.equal(vm.uploadPercent, 25);
        await uploading;

        assert.deepEqual(calls.uploadImport, [file]);
        assert.equal(vm.uploading, false);
        assert.equal(vm.uploadPercent, null);
        assert.equal(vm.selectedFile, null);
        assert.equal(vm.state(), "in_progress");
        assert.equal(vm.stageKey(), "takeout_import_stage_waiting");
        assert.equal(vm.canChooseFile(), false, "no upload while an import runs");
        assert.equal(timers.size, 1);
        assert.equal([...timers][0].delay, TAKEOUT_POLL_INTERVAL_MS);

        fire();
        await flush();
        assert.equal(vm.stageKey(), "takeout_import_stage_cases");
        assert.deepEqual(vm.progress(), { processed: 1, total: 4, percent: 25 });
        assert.equal(vm.progress(), vm.progress(), "the same object for the digest");
    });

    it("says the server is storing the package once it is all sent", async () => {
        const section = await init(createSection({
            upload:   [importOf()],
            progress: [{ loaded: 2048, total: 2048, lengthComputable: true }],
        }));
        section.vm.onFileSelected(zip());
        const uploading = section.vm.upload();
        assert.equal(section.vm.uploadSent(), true);
        await uploading;
        assert.equal(section.vm.uploadSent(), false);
    });

    it("does not send a second upload while one is being sent", async () => {
        const { vm, calls } = await init(createSection({ upload: [importOf()] }));
        vm.onFileSelected(zip());

        const first = vm.upload();
        await vm.upload();
        await first;
        assert.equal(calls.uploadImport.length, 1);
    });

    it("explains a 413 from the edge as a package over the limit", async () => {
        const { vm } = await init(createSection({ upload: [{ status: 413, data: "<html></html>" }] }));
        vm.onFileSelected(zip());

        await vm.upload();
        assert.deepEqual(vm.notice, { type: "danger", key: "takeout_import_error_package_too_large" });
        assert.equal(vm.sizeValues().maxSize, "104.9 MB");
        assert.equal(vm.canUpload(), true, "the teacher can try another file");
    });

    it("takes the limit of the route's PACKAGE_TOO_LARGE", async () => {
        const { vm } = await init(createSection({
            upload: [{ status: 413, data: { code: "PACKAGE_TOO_LARGE", maxBytes: 20_000_000 } }],
        }));
        vm.onFileSelected(zip());

        await vm.upload();
        assert.equal(vm.notice.key, "takeout_import_error_package_too_large");
        assert.equal(vm.sizeValues().maxSize, "20 MB");
    });

    it("names a size or connection problem when the upload got no answer", async () => {
        const { vm } = await init(createSection({ upload: [{ status: -1, data: null }] }));
        vm.onFileSelected(zip());

        await vm.upload();
        assert.deepEqual(vm.notice, { type: "danger", key: "takeout_import_upload_network_error" });
    });

    it("follows the import already in progress that a refusal carries", async () => {
        const running = importOf({ status: "processing", stage: "designs" });
        const { vm, timers } = await init(createSection({
            upload: [{ status: 409, data: { code: "IMPORT_IN_PROGRESS", import: running } }],
        }));
        vm.onFileSelected(zip());

        await vm.upload();
        assert.deepEqual(vm.notice, { type: "warning", key: "takeout_import_error_import_in_progress" });
        assert.equal(vm.state(), "in_progress");
        assert.equal(vm.stageKey(), "takeout_import_stage_designs");
        assert.equal(timers.size, 1);
    });

    it("shows why an administrator viewing the account cannot import", async () => {
        const { vm, timers } = await init(createSection({
            upload: [{ status: 403, data: { code: "IMPERSONATION_NOT_ALLOWED" } }],
        }));
        vm.onFileSelected(zip());

        await vm.upload();
        assert.deepEqual(vm.notice,
            { type: "warning", key: "takeout_import_error_impersonation_not_allowed" });
        assert.equal(vm.state(), "none");
        assert.equal(timers.size, 0);
    });

    it("adds no notice when the upload finds the session expired", async () => {
        const { vm } = await init(createSection({
            upload: [{ status: 401, data: { status: "expired" }, config: { url: "/takeout/imports" } }],
        }));
        vm.onFileSelected(zip());

        await vm.upload();
        assert.equal(vm.notice, null);
        assert.equal(vm.sessionExpired, true);
        assert.equal(vm.canChooseFile(), false);
    });
});

describe("takeout import section in progress", () => {
    it("shows the current progress after a reload and polls until the import ends", async () => {
        const processing = importOf({ status: "processing", stage: "validating" });
        const completed = importOf({ status: "completed", stage: "finishing", processedItems: 2,
            totalItems: 2, finishedAt: "2026-12-26T12:05:00.000Z",
            summary: { cases: [], designs: [], outcomeCounts: { activities: { "not-imported": 0 } } } });
        const section = await init(createSection({ answers: [latest(processing), latest(completed)] }));
        const { vm, calls, timers, fire } = section;

        assert.equal(vm.state(), "in_progress");
        assert.equal(vm.stageKey(), "takeout_import_stage_validating");
        assert.deepEqual(vm.progress(), { processed: 0, total: null, percent: null });
        assert.equal(vm.canChooseFile(), false);
        assert.match(vm.uploadedAtText(), /December 26, 2026/u);
        assert.equal(timers.size, 1);

        fire();
        await flush();
        assert.equal(calls.getLatestImport, 2);
        assert.equal(vm.loading, false, "a poll does not show the loading text");
        assert.equal(vm.state(), "completed");
        assert.equal(vm.summary().empty, true);
        assert.equal(vm.summary(), vm.summary(), "the same view for the digest");
        assert.equal(vm.canChooseFile(), true);
        assert.equal(timers.size, 0);
    });

    it("keeps polling after a failed poll", async () => {
        const processing = importOf({ status: "processing" });
        const section = await init(createSection({
            answers: [latest(processing), new Error("blip"), latest(processing)],
        }));
        const { vm, timers, fire } = section;

        fire();
        await flush();
        assert.equal(vm.loadFailed, false);
        assert.equal(vm.state(), "in_progress");
        assert.equal(timers.size, 1);
    });

    it("stops polling when the page closes", async () => {
        const { vm, calls, timers } = await init(createSection({ answers: [latest(importOf())] }));
        assert.equal(timers.size, 1);

        vm.$onDestroy();
        assert.equal(timers.size, 0);
        assert.equal(calls.getLatestImport, 1);
    });

    it("drops a status read that settles after the page closed", async () => {
        const section = createSection({ answers: [latest(importOf())] });
        section.vm.$onInit();
        section.vm.$onDestroy();
        await flush();

        assert.equal(section.vm.import, null);
        assert.equal(section.timers.size, 0);
    });
});

describe("takeout import section results", () => {
    it("explains a failure with its code, limit and package file", async () => {
        const failed = importOf({ status: "failed", errorCode: "ENTRY_CHECKSUM_MISMATCH",
            errorEntryPath: "cases/c1/case.json" });
        const { vm, timers } = await init(createSection({ answers: [latest(failed)] }));

        assert.equal(vm.state(), "failed");
        assert.equal(vm.errorKey(), "takeout_import_error_entry_checksum_mismatch");
        assert.equal(vm.canChooseFile(), true);
        assert.equal(timers.size, 0);

        vm.import = importOf({ status: "failed", errorCode: "SOMETHING_NEW" });
        assert.equal(vm.errorKey(), "takeout_import_error_unknown");
    });

    it("shows a completed import's summary", async () => {
        const summary = {
            cases:         [{ title: "Dilemma", outcome: "imported", reasons: [], droppedTags: [] }],
            designs:       [],
            outcomeCounts: { cases: { imported: 1 }, designs: {}, activities: { "not-imported": 2 } },
        };
        const { vm } = await init(createSection({
            answers: [latest(importOf({ status: "completed", summary,
                finishedAt: "2026-12-26T12:05:00.000Z" }))],
            language: "es_CL",
        }));

        assert.equal(vm.state(), "completed");
        assert.match(vm.finishedAtText(), /26 de diciembre de 2026/u);
        assert.equal(vm.summary().cases[0].link, "#!/cases");
        assert.equal(vm.summary().activities, 2);
    });
});
