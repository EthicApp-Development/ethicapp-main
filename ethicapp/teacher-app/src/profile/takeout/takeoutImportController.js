// What "Import my data" does (#1582, a port of the AngularJS
// TakeoutImportSectionController of
// components/takeout-import-section.component.js, epic #1460). The teacher
// chooses a takeout package, sees its upload progress, then its processing
// stage and items done, and finally a failure message or the summary of
// what was imported, what was already there and what was left out, and why.
//
// It reads the latest import and the package size limit when it starts and,
// while an import is uploaded or processing, asks again every
// TAKEOUT_POLL_INTERVAL_MS, as the export does: a poll is scheduled only
// once the previous request settles, and none is left behind once the
// section stops. Reloading the page during an import therefore shows its
// current progress, and no upload is offered until it ends.
//
// A file is checked before it is sent: a `.zip` within the limit. An
// expired session is handled by the teacher app's expiry flow (teacherApi
// starts it); the section then stops polling and adds nothing.
//
// Imported items link to the Cases page or the designs library, on its
// Archived tab for an archived item: the summary does not say which are, so
// once an import completed the section reads the teacher's archived cases
// and designs and links nothing until then, or if they cannot be read.
import { TAKEOUT_POLL_INTERVAL_MS } from '@ethicapp/teacher-helpers/takeout.js';
import {
  TAKEOUT_IMPORT_STATE,
  takeoutImportFileProblem,
  takeoutImportLinkedKinds,
  takeoutImportState,
  takeoutImportUploadFailure,
  uploadPercent
} from '@ethicapp/teacher-helpers/takeout-import.js';
import { API_ERROR_KINDS, isApiError } from '../../api/apiError.js';
import { createSectionStore } from './sectionStore.js';

const FILE_PROBLEM_KEYS = Object.freeze({
  not_zip: 'takeout_import_file_not_zip',
  too_large: 'takeout_import_file_too_large'
});

const NOT_KNOWN = Object.freeze({ cases: null, designs: null });

function isExpired(error) {
  return isApiError(error) && error.kind === API_ERROR_KINDS.EXPIRED;
}

// A refused upload as takeoutImportUploadFailure reads it, `{ status, data }`
// as $http rejected: an upload that got no answer has status 0.
function uploadRejection(error) {
  if (!isApiError(error)) {
    return {};
  }
  return {
    status: error.kind === API_ERROR_KINDS.NETWORK ? 0 : error.status,
    data: error.body
  };
}

/**
 * What the section shows for its state.
 * @param {object} state - The controller's state.
 */
export function takeoutImportView(state) {
  const status = takeoutImportState(state.import);
  const settled = !state.loading && !state.loadFailed;
  // No upload while an import runs, while the status is unknown, or once
  // the session expired.
  const canChooseFile = settled && !state.uploading && !state.sessionExpired &&
    status !== TAKEOUT_IMPORT_STATE.IN_PROGRESS;
  const problem = takeoutImportFileProblem(state.selectedFile, state.maxBytes);
  const fileProblemKey = problem ? FILE_PROBLEM_KEYS[problem] : null;
  return {
    status,
    settled,
    canChooseFile,
    fileProblemKey,
    canUpload: canChooseFile && Boolean(state.selectedFile) && fileProblemKey === null,
    // The upload is sent; the server is still storing it.
    uploadSent: state.uploading && state.uploadPercent === 100
  };
}

/**
 * @param {object} options
 * @param {{ takeoutApi: object, casesApi: object, designsApi: object }} options.services
 *     The takeout API, and the cases and designs APIs for the archived items.
 * @param {(message: string, error: unknown) => void} [options.logError]
 */
export function createTakeoutImportController({
  services,
  logError = (message, error) => console.error(message, error)
}) {
  const { takeoutApi, casesApi, designsApi } = services;
  const store = createSectionStore({
    import: null,
    maxBytes: null,
    loading: true,
    loadFailed: false,
    sessionExpired: false,
    selectedFile: null,
    uploading: false,
    uploadPercent: null,
    notice: null,
    // The UUIDs of the teacher's archived cases and designs, for the import
    // `archivedFor`; null while not known.
    archived: NOT_KNOWN
  });
  let running = false;
  // Status reads not settled yet.
  let pendingLoads = 0;
  let sequence = 0;
  let poll = null;
  let archivedFor = null;

  function status() {
    return takeoutImportState(store.get().import);
  }

  function cancelPoll() {
    clearTimeout(poll);
    poll = null;
  }

  function schedulePoll() {
    cancelPoll();
    if (!running || store.get().sessionExpired || status() !== TAKEOUT_IMPORT_STATE.IN_PROGRESS) {
      return;
    }
    poll = setTimeout(() => {
      poll = null;
      load({ polling: true });
    }, TAKEOUT_POLL_INTERVAL_MS);
  }

  async function archivedCaseUuids() {
    try {
      const cases = await casesApi.archived();
      return new Set(cases.map((item) => item?.caseUuid).filter(Boolean));
    } catch (error) {
      logError('[TakeoutImportSection] Could not read the archived cases.', error);
      return null;
    }
  }

  // The designs list holds the teacher's own designs, archived or not, and
  // others' public ones, which are never archived.
  async function archivedDesignUuids() {
    try {
      const designs = await designsApi.list();
      return new Set(designs
        .filter((design) => design?.archived === true)
        .map((design) => design.uuid)
        .filter(Boolean));
    } catch (error) {
      logError('[TakeoutImportSection] Could not read the designs.', error);
      return null;
    }
  }

  // Once per completed import, and only for the kinds it imported.
  async function lookUpArchived() {
    const item = store.get().import;
    if (!running || status() !== TAKEOUT_IMPORT_STATE.COMPLETED || !item?.summary ||
      archivedFor === item.id) {
      return;
    }
    archivedFor = item.id;
    store.set({ archived: NOT_KNOWN });
    const kinds = takeoutImportLinkedKinds(item.summary);
    const [cases, designs] = await Promise.all([
      kinds.cases ? archivedCaseUuids() : null,
      kinds.designs ? archivedDesignUuids() : null
    ]);
    if (!running || archivedFor !== item.id) {
      return;
    }
    store.set({ archived: { cases, designs } });
  }

  // Reads the latest import and the limit. A failed poll keeps the import
  // shown and polls again; a failed first read offers to try again.
  async function load({ polling = false } = {}) {
    const mine = ++sequence;
    const isCurrent = () => running && sequence === mine;
    pendingLoads += 1;
    cancelPoll();
    store.set(polling ? { loadFailed: false } : { loading: true, loadFailed: false });

    const patch = { loading: false };
    try {
      const latest = await takeoutApi.getLatestImport();
      patch.import = latest.import;
      patch.maxBytes = latest.maxBytes ?? store.get().maxBytes;
    } catch (error) {
      if (isCurrent() && isExpired(error)) {
        patch.sessionExpired = true;
      } else if (isCurrent()) {
        logError('[TakeoutImportSection] Could not read the import status.', error);
        if (!polling) {
          patch.loadFailed = true;
        }
      }
    } finally {
      pendingLoads -= 1;
    }
    if (!isCurrent()) {
      return;
    }
    store.set(patch);
    schedulePoll();
    lookUpArchived();
  }

  function chooseFile(file) {
    if (!file || store.get().uploading) {
      return;
    }
    store.set({ selectedFile: file, notice: null });
  }

  function onProgress(event, isCurrent) {
    if (isCurrent()) {
      store.set({ uploadPercent: uploadPercent(event) });
    }
  }

  async function upload() {
    const state = store.get();
    if (!takeoutImportView(state).canUpload) {
      return;
    }
    const file = state.selectedFile;
    const isCurrent = () => running;
    store.set({ uploading: true, uploadPercent: 0, notice: null });
    // A status read in flight would otherwise overwrite the new import.
    sequence += 1;
    cancelPoll();

    const patch = { uploading: false, uploadPercent: null };
    try {
      patch.import = await takeoutApi.uploadImport(file, {
        onProgress: (event) => onProgress(event, isCurrent)
      });
      patch.selectedFile = null;
    } catch (error) {
      if (!isCurrent()) {
        return;
      }
      if (isExpired(error)) {
        store.set({ ...patch, sessionExpired: true });
        return;
      }
      const failure = takeoutImportUploadFailure(uploadRejection(error), store.get().maxBytes);
      if (!failure.expected) {
        logError('[TakeoutImportSection] Could not upload the package.', error);
      }
      if (failure.import) {
        patch.import = failure.import;
      }
      if (failure.clearFile) {
        patch.selectedFile = null;
      }
      if (typeof failure.maxBytes === 'number') {
        patch.maxBytes = failure.maxBytes;
      }
      patch.notice = { tone: failure.type, key: failure.key };
    }
    if (!isCurrent()) {
      return;
    }
    store.set(patch);
    schedulePoll();
  }

  return {
    store,
    // StrictMode stops and starts the section once as it mounts: a status
    // read still in flight is kept rather than sent again, and applies once
    // the section runs again. Answers that settle while it is stopped are
    // dropped.
    start() {
      running = true;
      if (pendingLoads === 0) {
        load();
      }
    },
    stop() {
      running = false;
      cancelPoll();
    },
    load: () => load(),
    chooseFile,
    upload
  };
}
