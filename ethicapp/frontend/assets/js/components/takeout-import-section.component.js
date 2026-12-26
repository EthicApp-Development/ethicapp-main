// "Import my data" on the teacher's profile page (#1466, epic #1460), next
// to "Download my data". The teacher chooses a takeout package, sees its
// upload progress, then its processing stage and items done, and finally a
// failure message or the summary of what was imported, what was already
// there and what was left out, and why.
//
// The section reads the latest import and the package size limit when it
// opens and, while an import is uploaded or processing, asks again every
// TAKEOUT_POLL_INTERVAL_MS, as the export section does: a poll is scheduled
// only once the previous request settles, and none is left behind when the
// profile page closes. Reloading the page during an import therefore shows
// its current progress, and no upload is offered until it ends.
//
// A file is checked before it is sent: a `.zip` within the limit. An
// expired session is handled by the session expiry interceptor (its notice
// and redirect); the section then stops polling and adds nothing.
//
// Imported items link to the Cases or Designs page, on its Archived tab for
// an archived item: the summary does not say which are, so once an import
// completed the section reads the teacher's archived cases and designs
// (CasesCatalogService, DesignCatalogService) and links nothing until then,
// or if they cannot be read.
//
// An administrator viewing the account is not known to the page before an
// upload: the shell's "back to management console" banner is server-rendered
// (views/home.ejs). The upload's refusal says so.

import { uiLanguageOf } from "../helpers/activity-dates.js";
import {
    formatTakeoutDate,
    formatTakeoutSize,
    TAKEOUT_POLL_INTERVAL_MS,
} from "../helpers/takeout.js";
import {
    TAKEOUT_IMPORT_STATE,
    takeoutImportErrorKey,
    takeoutImportFileProblem,
    takeoutImportLinkedKinds,
    takeoutImportProgress,
    takeoutImportStageKey,
    takeoutImportState,
    takeoutImportSummaryView,
    takeoutImportUploadFailure,
    uploadPercent,
} from "../helpers/takeout-import.js";
import { isExpiredSessionResponse } from "../services/session-expiry.service.js";

const FILE_PROBLEM_KEYS = Object.freeze({
    not_zip:   "takeout_import_file_not_zip",
    too_large: "takeout_import_file_too_large",
});

export function TakeoutImportSectionController($scope, $timeout, $translate, TakeoutService,
    CasesCatalogService, DesignCatalogService) {
    const vm = this;
    let destroyed = false;
    let poll = null;
    let loadSequence = 0;
    let summarySource;
    let summaryArchived;
    let summaryView = null;
    // The UUIDs of the teacher's archived cases and designs, for the import
    // `archivedFor`; null while not known.
    let archived = { cases: null, designs: null };
    let archivedFor = null;
    let progressCache = null;
    let sizeValuesCache = null;
    const formatted = new Map();

    vm.import = null;
    vm.maxBytes = null;
    vm.loading = false;
    vm.loadFailed = false;
    vm.sessionExpired = false;
    vm.selectedFile = null;
    vm.uploading = false;
    vm.uploadPercent = null;
    vm.notice = null;

    vm.$onInit = function() {
        vm.load();
    };

    vm.$onDestroy = function() {
        destroyed = true;
        cancelPoll();
    };

    function cancelPoll() {
        if (poll) {
            $timeout.cancel(poll);
            poll = null;
        }
    }

    function schedulePoll() {
        cancelPoll();
        if (destroyed || vm.sessionExpired || vm.state() !== TAKEOUT_IMPORT_STATE.IN_PROGRESS) {
            return;
        }
        poll = $timeout(() => {
            poll = null;
            vm.load({ polling: true });
        }, TAKEOUT_POLL_INTERVAL_MS);
    }

    // The interceptor already shows the notice and signs the teacher out.
    function expired(error) {
        if (isExpiredSessionResponse(error)) {
            vm.sessionExpired = true;
            cancelPoll();
            return true;
        }
        return false;
    }

    // Reads the latest import and the limit. A failed poll keeps the import
    // shown and polls again; a failed first read offers to try again.
    vm.load = async function({ polling = false } = {}) {
        const sequence = ++loadSequence;
        cancelPoll();
        if (!polling) {
            vm.loading = true;
        }
        vm.loadFailed = false;

        try {
            const latest = await TakeoutService.getLatestImport();
            if (destroyed || sequence !== loadSequence) {
                return;
            }
            vm.import = latest.import;
            vm.maxBytes = latest.maxBytes ?? vm.maxBytes;
        } catch (error) {
            if (destroyed || sequence !== loadSequence) {
                return;
            }
            if (!expired(error)) {
                console.error("[takeoutImportSection] Could not read the import status.", error);
                if (!polling) {
                    vm.loadFailed = true;
                }
            }
        } finally {
            if (!destroyed && sequence === loadSequence) {
                vm.loading = false;
                schedulePoll();
                lookUpArchived();
                $scope.$applyAsync();
            }
        }
    };

    async function archivedCaseUuids() {
        try {
            const cases = await CasesCatalogService.loadArchivedCases();
            return new Set(cases.map(item => item?.caseUuid).filter(Boolean));
        } catch (error) {
            console.error("[takeoutImportSection] Could not read the archived cases.", error);
            return null;
        }
    }

    // The designs list holds the teacher's own designs, archived or not,
    // and others' public ones, which are never archived.
    async function archivedDesignUuids() {
        if (!await DesignCatalogService.loadDesigns()) {
            return null;
        }
        return new Set(DesignCatalogService.designs
            .filter(design => design?.archived === true)
            .map(design => design.uuid)
            .filter(Boolean));
    }

    // Once per completed import, and only for the kinds it imported.
    async function lookUpArchived() {
        const item = vm.import;
        if (destroyed || vm.state() !== TAKEOUT_IMPORT_STATE.COMPLETED || !item?.summary
            || archivedFor === item.id) {
            return;
        }
        archivedFor = item.id;
        archived = { cases: null, designs: null };
        const kinds = takeoutImportLinkedKinds(item.summary);
        const [cases, designs] = await Promise.all([
            kinds.cases ? archivedCaseUuids() : null,
            kinds.designs ? archivedDesignUuids() : null,
        ]);
        if (destroyed || archivedFor !== item.id) {
            return;
        }
        archived = { cases, designs };
        $scope.$applyAsync();
    }

    vm.state = function() {
        return takeoutImportState(vm.import);
    };

    // No upload while an import runs, while the status is unknown, or once
    // the session expired.
    vm.canChooseFile = function() {
        return !vm.loading && !vm.loadFailed && !vm.uploading && !vm.sessionExpired
            && vm.state() !== TAKEOUT_IMPORT_STATE.IN_PROGRESS;
    };

    vm.onFileSelected = function(file) {
        if (!file || vm.uploading) {
            return;
        }
        vm.selectedFile = file;
        vm.notice = null;
    };

    vm.fileProblemKey = function() {
        const problem = takeoutImportFileProblem(vm.selectedFile, vm.maxBytes);
        return problem ? FILE_PROBLEM_KEYS[problem] : null;
    };

    vm.canUpload = function() {
        return vm.canChooseFile() && Boolean(vm.selectedFile) && vm.fileProblemKey() === null;
    };

    function onProgress(event) {
        if (destroyed) {
            return;
        }
        vm.uploadPercent = uploadPercent(event);
        $scope.$applyAsync();
    }

    vm.upload = async function() {
        if (!vm.canUpload()) {
            return;
        }
        const file = vm.selectedFile;
        vm.uploading = true;
        vm.uploadPercent = 0;
        vm.notice = null;
        // A status read in flight would otherwise overwrite the new import.
        loadSequence += 1;
        cancelPoll();

        try {
            const created = await TakeoutService.uploadImport(file, { onProgress });
            if (destroyed) {
                return;
            }
            vm.import = created;
            vm.selectedFile = null;
        } catch (error) {
            if (destroyed || expired(error)) {
                return;
            }
            const failure = takeoutImportUploadFailure(error, vm.maxBytes);
            if (!failure.expected) {
                console.error("[takeoutImportSection] Could not upload the package.", error);
            }
            if (failure.import) {
                vm.import = failure.import;
            }
            if (failure.clearFile) {
                vm.selectedFile = null;
            }
            if (typeof failure.maxBytes === "number") {
                vm.maxBytes = failure.maxBytes;
            }
            vm.notice = { type: failure.type, key: failure.key };
        } finally {
            if (!destroyed) {
                vm.uploading = false;
                vm.uploadPercent = null;
                schedulePoll();
                $scope.$applyAsync();
            }
        }
    };

    // The upload is sent; the server is still storing it.
    vm.uploadSent = function() {
        return vm.uploading && vm.uploadPercent === 100;
    };

    vm.stageKey = function() {
        return takeoutImportStageKey(vm.import?.stage ?? null);
    };

    vm.progress = function() {
        const progress = takeoutImportProgress(vm.import);
        const key = `${progress.processed}|${progress.total}|${progress.percent}`;
        if (progressCache?.key !== key) {
            progressCache = { key, value: progress };
        }
        return progressCache.value;
    };

    vm.errorKey = function() {
        return takeoutImportErrorKey(vm.import?.errorCode ?? null);
    };

    // The summary view is rebuilt only when the summary or the archived
    // items change, so the digest sees the same rows.
    vm.summary = function() {
        const summary = vm.import?.summary ?? null;
        if (summary !== summarySource || archived !== summaryArchived) {
            summarySource = summary;
            summaryArchived = archived;
            summaryView = takeoutImportSummaryView(summary, archived);
        }
        return summaryView;
    };

    // The digest asks for these often: each value is formatted once per
    // value and UI language.
    function memo(kind, value, format) {
        const key = `${kind}|${value}|${uiLanguageOf($translate)}`;
        if (!formatted.has(key)) {
            formatted.set(key, format(value, uiLanguageOf($translate)));
        }
        return formatted.get(key);
    }

    // The parameters of the messages that name the limit or the file size.
    vm.sizeValues = function() {
        const maxSize = memo("size", vm.maxBytes, formatTakeoutSize);
        const size = memo("size", vm.selectedFile?.size ?? null, formatTakeoutSize);
        const key = `${maxSize}|${size}`;
        if (sizeValuesCache?.key !== key) {
            sizeValuesCache = { key, value: { maxSize, size } };
        }
        return sizeValuesCache.value;
    };

    vm.selectedSizeText = function() {
        return memo("size", vm.selectedFile?.size ?? null, formatTakeoutSize);
    };

    vm.uploadedAtText = function() {
        return memo("date", vm.import?.uploadedAt ?? null, formatTakeoutDate);
    };

    vm.finishedAtText = function() {
        return memo("date", vm.import?.finishedAt ?? null, formatTakeoutDate);
    };
}

export default {
    controller: [
        "$scope", "$timeout", "$translate", "TakeoutService", "CasesCatalogService",
        "DesignCatalogService", TakeoutImportSectionController,
    ],
    templateUrl: "/assets/static/views/teacher/fragments/takeout-import-section.template.html",
};
