// The takeout endpoints (#1582, epic #1503), over the teacher app's API
// client (src/api/apiClient.js): the package of the teacher's own cases,
// designs and activities (epic #1296, backend/controllers/takeout.js) and
// the import of such a package (epic #1460, controllers/takeout-imports.js).
// A port of the AngularJS TakeoutService
// (ethicapp/frontend/assets/js/services/takeout.service.js), request for
// request:
//
// - GET /takeout, the latest request;
// - POST /takeout, a new request;
// - GET /takeout/imports/latest, the latest import and the size limit;
// - POST /takeout/imports, the upload, with its progress.
//
// The APIs act on the session's account only. Methods resolve the useful
// part of the answer. A refused request rejects with the client's ApiError
// (its `status`, `code`, `kind` and `body`); an answer of another shape
// rejects with an Error.
import { takeoutDownloadUrl } from '@ethicapp/teacher-helpers/takeout.js';
import { teacherApi } from '../../api/teacherApi.js';
import { invalidAnswer, isPlainObject } from '../../designs/api/apiAnswers.js';

export const IMPERSONATION_NOT_ALLOWED = 'IMPERSONATION_NOT_ALLOWED';

// The multipart field the import route reads the package from.
export const TAKEOUT_IMPORT_FIELD = 'package';

/** The outcomes of `requestPackage`. */
export const TAKEOUT_REQUEST_OUTCOMES = Object.freeze({
  CREATED: 'created',
  IN_PROGRESS: 'in_progress',
  IMPERSONATION: 'impersonation'
});

function requestOf(body, path) {
  if (isPlainObject(body) && 'request' in body) {
    return body.request ?? null;
  }
  throw invalidAnswer(path);
}

function latestImportOf(body, path) {
  if (isPlainObject(body) && 'import' in body) {
    const maxBytes = Number(body.maxBytes);
    return {
      import: body.import ?? null,
      maxBytes: Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : null
    };
  }
  throw invalidAnswer(path);
}

/**
 * @param {{ get: Function, post: Function, upload: Function }} api - An API
 *     client (createApiClient), such as the page's `teacherApi`.
 */
export function createTakeoutApi(api) {
  return {
    /**
     * The teacher's latest request, whatever its status, or null:
     * `{ id, status, requestedAt, expiresAt, sizeBytes, errorCode, ... }`.
     * @returns {Promise<object|null>}
     */
    async getLatest() {
      return requestOf(await api.get('/takeout'), '/takeout');
    },

    /**
     * Asks for a package. Resolves `{ outcome, request }`: "created" for a
     * new request, "in_progress" for the one already being built, and
     * "impersonation" with no request when an administrator viewing the
     * account asked (403 IMPERSONATION_NOT_ALLOWED). Other refusals reject.
     */
    async requestPackage() {
      try {
        const body = await api.post('/takeout');
        return {
          outcome: body?.created === false
            ? TAKEOUT_REQUEST_OUTCOMES.IN_PROGRESS
            : TAKEOUT_REQUEST_OUTCOMES.CREATED,
          request: requestOf(body, '/takeout')
        };
      } catch (error) {
        if (error?.status === 403 && error?.code === IMPERSONATION_NOT_ALLOWED) {
          return { outcome: TAKEOUT_REQUEST_OUTCOMES.IMPERSONATION, request: null };
        }
        throw error;
      }
    },

    /** Where a ready package is downloaded from. */
    downloadUrl(id) {
      return takeoutDownloadUrl(id);
    },

    /**
     * The teacher's latest import, whatever its status, or null, and the
     * package size limit in bytes (null when the answer has none):
     * `{ import, maxBytes }`.
     */
    async getLatestImport() {
      const path = '/takeout/imports/latest';
      return latestImportOf(await api.get(path), path);
    },

    /**
     * Uploads a package for an import and resolves the import the server
     * recorded. A refusal rejects with the ApiError, whose `body` holds the
     * route's `code`, and `maxBytes` or `import` when it sends them
     * (takeoutImportUploadFailure of helpers/takeout-import.js reads them).
     * @param {File} file
     * @param {{ onProgress?: (event: ProgressEvent) => void, signal?: AbortSignal }} [options]
     */
    async uploadImport(file, { onProgress, signal } = {}) {
      const path = '/takeout/imports';
      const body = new FormData();
      body.append(TAKEOUT_IMPORT_FIELD, file, file?.name);
      const answer = await api.upload(path, body, { onProgress, signal });
      if (!isPlainObject(answer?.import)) {
        throw invalidAnswer(path);
      }
      return answer.import;
    }
  };
}

/** The page's takeout API, over teacherApi. */
export const takeoutApi = createTakeoutApi(teacherApi);
