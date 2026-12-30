// The designs endpoints (#1552, epic #1505), over the teacher app's API
// client (src/api/apiClient.js): ethicapp/backend/controllers/designs.js. A
// port of the AngularJS DesignCatalogService
// (ethicapp/frontend/assets/js/services/design-catalog.service.js) without
// its cached list: a page that keeps the list keeps it itself.
//
// A design is answered as `{ design, ...row }` (#1326): the stored
// ethicapp-design/v2 document under `design`, and the row's fields beside it
// (id, caseId, languageCode, visibility, archived, inUse, ...). Saving sends
// the document as `design` and the row's fields on their own; nothing is
// copied between the two.
//
// Each method resolves the answer's useful part or rejects: with the
// client's ApiError when the server refused (designRefusalOf() in
// designRefusals.js reads its code), with an Error for an answer of another
// shape, and with a TypeError, before any request, for an id that is not
// one or a save that would lose the case or the tags.
import { teacherApi } from '../../api/teacherApi.js';
import {
  contentRevisionOf,
  invalidAnswer,
  isPlainObject,
  okResult,
  positiveId
} from '../../api/apiAnswers.js';

function designPath(designId) {
  return `/designs/${positiveId(designId, 'design')}`;
}

// The row fields a create or a save sends beside the document. PATCH
// /designs/:id stores a missing `caseId` as no case and missing `tagIds` as
// no tags, so a save must always send both.
function rowFields({ caseId, languageCode, tagIds, visibility, licenseCode, attributionText }) {
  if (caseId === undefined) {
    throw new TypeError('A design is saved with its caseId (null for none).');
  }
  if (!Array.isArray(tagIds)) {
    throw new TypeError('A design is saved with its tagIds (an empty array for none).');
  }
  const fields = { caseId, languageCode, tagIds };
  if (visibility !== undefined) {
    fields.visibility = visibility;
  }
  if (licenseCode !== undefined) {
    fields.licenseCode = licenseCode;
  }
  if (attributionText !== undefined) {
    fields.attributionText = attributionText;
  }
  return fields;
}

function requireDocument(design) {
  if (!isPlainObject(design)) {
    throw new TypeError('A design is saved with its document.');
  }
  return design;
}

/**
 * @param {{ get: Function, post: Function, patch: Function, delete: Function }} api
 *     An API client (createApiClient), such as the page's `teacherApi`.
 */
export function createDesignsApi(api) {
  const designs = {
    /**
     * The teacher's designs and the public designs of others (GET /designs),
     * newest first. Each is `{ design, id, caseId, languageCode, tags,
     * visibility, public, archived, inUse, complete, userOwned, case...,
     * importable? }`; another teacher's design carries `importable`. The
     * list carries no content revision and no completeness errors.
     * @returns {Promise<object[]>}
     */
    async list() {
      return okResult(await api.get('/designs'), '/designs', Array.isArray);
    },

    /**
     * One design (GET /designs/:id): `{ design, id, uuid, caseId,
     * languageCode, licenseCode, attributionText, visibility, public,
     * archived, userOwned, createdAt, complete, completenessErrors,
     * available, inUse, contentRevision }`. The answer has no tags (see
     * getWithTags). Rejects with the 404 of a design the teacher may not
     * read.
     */
    async get(designId) {
      const path = designPath(designId);
      const found = okResult(await api.get(path), path, isPlainObject);
      return { ...found, contentRevision: contentRevisionOf(found.contentRevision) };
    },

    /**
     * One design as get() answers it, with the `tags` (tag objects) the list
     * gives it, or an empty array when the list does not hold it. What the
     * editor loads: a save replaces the design's tags with the ids it sends.
     */
    async getWithTags(designId) {
      const [found, listed] = await Promise.all([designs.get(designId), designs.list()]);
      const entry = listed.find((candidate) => Number(candidate?.id) === Number(found.id));
      return { ...found, tags: Array.isArray(entry?.tags) ? entry.tags : [] };
    },

    /**
     * Creates a design (POST /designs) from its document and row fields.
     * Resolves `{ id, warnings, caseInputs }`.
     * @param {{ design: object, caseId: number|null, languageCode?: string,
     *     tagIds: number[], visibility?: string, licenseCode?: string,
     *     attributionText?: string|null }} fields
     */
    async create(fields) {
      const body = { design: requireDocument(fields?.design), ...rowFields(fields ?? {}) };
      const answer = await api.post('/designs', body);
      if (answer?.status !== 'ok' || !Number.isSafeInteger(answer.id)) {
        throw invalidAnswer('/designs');
      }
      return {
        id: answer.id,
        warnings: Array.isArray(answer.warnings) ? answer.warnings : [],
        caseInputs: answer.caseInputs ?? null
      };
    },

    /**
     * Saves a design (PATCH /designs/:id): its document and row fields.
     * `expectedContentRevision`, the `contentRevision` of the last get() or
     * save, makes the server refuse with 409 DESIGN_CHANGED when the design
     * changed since (#1438); it is sent unless null or undefined. A
     * visibility, license or attribution left out keeps its stored value.
     * Resolves `{ contentRevision, warnings, caseInputs, complete,
     * completenessErrors }`, the revision being null when the answer has
     * none; `complete` and `completenessErrors` are the completeness the
     * save stored (#1559), null when the answer has none.
     * @param {number} designId
     * @param {{ design: object, caseId: number|null, languageCode?: string,
     *     tagIds: number[], expectedContentRevision?: number|null,
     *     visibility?: string, licenseCode?: string,
     *     attributionText?: string|null }} fields
     */
    async update(designId, fields) {
      const path = designPath(designId);
      const body = { design: requireDocument(fields?.design), ...rowFields(fields ?? {}) };
      const expected = fields.expectedContentRevision;
      if (expected !== undefined && expected !== null) {
        body.expectedContentRevision = expected;
      }
      const answer = await api.patch(path, body);
      if (answer?.status !== 'ok') {
        throw invalidAnswer(path);
      }
      return {
        contentRevision: contentRevisionOf(answer.contentRevision),
        warnings: Array.isArray(answer.warnings) ? answer.warnings : [],
        caseInputs: answer.caseInputs ?? null,
        complete: typeof answer.complete === 'boolean' ? answer.complete : null,
        completenessErrors: Array.isArray(answer.completenessErrors) ? answer.completenessErrors : null
      };
    },

    /**
     * Publishes a private design or makes a public one private
     * (PATCH /designs/:id/toggle_public). Resolves `{ id, visibility,
     * public, caseId }`. Publishing a design whose case is private is
     * refused with CASE_VISIBILITY_REQUIRED: the case is published first,
     * through casesApi.updateSharing.
     */
    async togglePublic(designId) {
      const path = `${designPath(designId)}/toggle_public`;
      return okResult(await api.patch(path), path, isPlainObject);
    },

    /**
     * Archives (`archived` true) or restores a design
     * (PATCH /designs/:id/archive). Resolves `{ id, archived }`.
     */
    async setArchived(designId, archived) {
      const path = `${designPath(designId)}/archive`;
      return okResult(await api.patch(path, { archived: archived === true }), path, isPlainObject);
    },

    /**
     * Copies a design into the teacher's (POST /designs/:id/duplicate): their
     * own design, or another teacher's public one (an import). The copy gets
     * a copy of the case when the case is not the teacher's. Resolves
     * `{ id, caseId }` of the copy. DESIGN_CASE_NOT_IMPORTABLE when the case
     * may no longer be copied.
     */
    async duplicate(designId) {
      const path = `${designPath(designId)}/duplicate`;
      const answer = await api.post(path);
      if (answer?.status !== 'ok' || !Number.isSafeInteger(answer.id)) {
        throw invalidAnswer(path);
      }
      return { id: answer.id, caseId: answer.caseId ?? null };
    },

    /**
     * Deletes one of the teacher's designs (DELETE /designs/:id). Refused
     * with DESIGN_IN_USE when an activity uses it.
     */
    async remove(designId) {
      const path = designPath(designId);
      const answer = await api.delete(path);
      if (answer?.status !== 'ok') {
        throw invalidAnswer(path);
      }
    },

    /**
     * Whether the design's stored completeness is true (GET
     * /designs/:id/valid), the rule the launch applies.
     * @returns {Promise<boolean>}
     */
    async isValid(designId) {
      const path = `${designPath(designId)}/valid`;
      const answer = await api.get(path);
      if (answer?.status !== 'ok' || typeof answer.valid !== 'boolean') {
        throw invalidAnswer(path);
      }
      return answer.valid;
    },

    /**
     * The AI services the design enables, by phase, and whether each can run
     * in an activity launched now (GET /designs/:id/ai-services, #969): `{
     * phaseNumber, serviceId, canRun }`, an empty array for a design with
     * none. Rejects with the 404 of a design the teacher may not launch.
     * What the launch wizard checks (#1581).
     * @returns {Promise<Array<{ phaseNumber: number, serviceId: string, canRun: boolean }>>}
     */
    async aiServices(designId) {
      const path = `${designPath(designId)}/ai-services`;
      const answer = await api.get(path);
      if (answer?.status !== 'ok' || !Array.isArray(answer.services)) {
        throw invalidAnswer(path);
      }
      return answer.services;
    },

    /**
     * The design's case with its sharing details and material (GET
     * /designs/:id/case): `{ id, title, authorFirstname, authorLastname,
     * authorEmail, visibility, licenseCode, attributionText, rightsStatus,
     * licenseNotes, permissionStatement, commercialSource, videos,
     * documents }`, or null for a design without a case.
     */
    async designCase(designId) {
      const path = `${designPath(designId)}/case`;
      return okResult(await api.get(path), path, (result) => result === null || isPlainObject(result));
    },

    /**
     * The case inputs the services of a design being edited require, and
     * which of them the case does not provide (POST /designs/case-inputs,
     * #1220), as a save would check them. Resolves `{ inputs, missing,
     * unchecked }`. `designId`, a design of the teacher's, lets its stored
     * case be checked even if the teacher may no longer pick it.
     * @param {{ design: object, caseId: number|null, designId?: number|null }} request
     */
    async checkCaseInputs({ design, caseId = null, designId = null }) {
      const body = {
        design: requireDocument(design),
        caseId: caseId ?? null,
        designId: designId === null || designId === undefined ? null : positiveId(designId, 'design')
      };
      return okResult(await api.post('/designs/case-inputs', body), '/designs/case-inputs', isPlainObject);
    },

    /**
     * The licenses a design or a case may carry (GET /licenses): `{ code,
     * name, url, allows_derivatives, requires_attribution, share_alike,
     * non_commercial }`, by code.
     */
    async licenses() {
      return okResult(await api.get('/licenses'), '/licenses', Array.isArray);
    },

    /**
     * The languages a design may be written in (GET /languages): `{ code,
     * name, native_name, sort_order }`, in their order.
     */
    async languages() {
      return okResult(await api.get('/languages'), '/languages', Array.isArray);
    }
  };

  return designs;
}

/** The page's designs API, over teacherApi. */
export const designsApi = createDesignsApi(teacherApi);
