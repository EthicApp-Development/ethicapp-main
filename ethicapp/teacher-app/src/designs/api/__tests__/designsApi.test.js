// @vitest-environment node
// The designs endpoints (#1552): request shapes, answers, and each coded
// refusal of controllers/designs.js read through designRefusalOf().
import { describe, expect, it } from 'vitest';
import { API_ERROR_KINDS, ApiError } from '../../../api/apiError.js';
import { createDesignsApi } from '../designsApi.js';
import { DESIGN_REFUSAL_CODES, designRefusalOf, isDesignRefusal } from '../designRefusals.js';
import { fakeServer, rejectionOf } from './apiTestSupport.js';

const DOCUMENT = Object.freeze({ schemaVersion: 'ethicapp-design/v2', title: 'Caso', phases: [] });

function saveFields(overrides = {}) {
  return { design: DOCUMENT, caseId: 4, languageCode: 'es_CL', tagIds: [2, 3], ...overrides };
}

describe('createDesignsApi reads', () => {
  it('lists the designs', async () => {
    const designs = [{ id: 9, design: DOCUMENT, tags: [] }];
    const server = fakeServer([200, { status: 'ok', result: designs }]);

    await expect(createDesignsApi(server.client).list()).resolves.toEqual(designs);
    expect(server.requests()).toEqual([{ method: 'GET', url: '/designs', body: undefined }]);
  });

  it('reads a design with its content revision', async () => {
    const server = fakeServer([200, { status: 'ok', result: { id: 9, design: DOCUMENT, contentRevision: 7 } }]);

    await expect(createDesignsApi(server.client).get('9')).resolves.toMatchObject({ id: 9, contentRevision: 7 });
    expect(server.requests()[0].url).toBe('/designs/9');
  });

  it('gives a null revision when the answer has none', async () => {
    const server = fakeServer([200, { status: 'ok', result: { id: 9, design: DOCUMENT, contentRevision: 0 } }]);

    await expect(createDesignsApi(server.client).get(9)).resolves.toMatchObject({ contentRevision: null });
  });

  it('adds the tags the list gives the design', async () => {
    const tags = [{ id: 2, code: 'privacy', label: 'Privacy' }];
    const server = fakeServer(
      [200, { status: 'ok', result: { id: 9, design: DOCUMENT, contentRevision: 3 } }],
      [200, { status: 'ok', result: [{ id: 8, tags: [] }, { id: 9, tags }] }]
    );

    await expect(createDesignsApi(server.client).getWithTags(9))
      .resolves.toMatchObject({ id: 9, contentRevision: 3, tags });
    expect(server.requests().map((request) => request.url)).toEqual(['/designs/9', '/designs']);
  });

  it('refuses an id that is not one before sending anything', async () => {
    const server = fakeServer();
    const api = createDesignsApi(server.client);

    await expect(api.get('9/../x')).rejects.toThrow(TypeError);
    await expect(api.remove(0)).rejects.toThrow(TypeError);
    expect(server.fetch).not.toHaveBeenCalled();
  });

  it('rejects an answer of another shape', async () => {
    const server = fakeServer([200, { status: 'ok', result: null }]);

    await expect(createDesignsApi(server.client).list()).rejects.toThrow('Unexpected answer from /designs.');
  });

  it('reads the validity, the case, licenses and languages', async () => {
    const designCase = { id: 4, title: 'Caso', visibility: 'private' };
    const server = fakeServer(
      [200, { status: 'ok', valid: false }],
      [200, { status: 'ok', result: designCase }],
      [200, { status: 'ok', result: null }],
      [200, { status: 'ok', result: [{ code: 'CC-BY-4.0' }] }],
      [200, { status: 'ok', result: [{ code: 'es_CL' }] }]
    );
    const api = createDesignsApi(server.client);

    await expect(api.isValid(9)).resolves.toBe(false);
    await expect(api.designCase(9)).resolves.toEqual(designCase);
    await expect(api.designCase(10)).resolves.toBeNull();
    await expect(api.licenses()).resolves.toEqual([{ code: 'CC-BY-4.0' }]);
    await expect(api.languages()).resolves.toEqual([{ code: 'es_CL' }]);
    expect(server.requests().map((request) => request.url))
      .toEqual(['/designs/9/valid', '/designs/9/case', '/designs/10/case', '/licenses', '/languages']);
  });

  it('reads the AI services a launch would run (#1581)', async () => {
    const services = [{ phaseNumber: 1, serviceId: 'mock', canRun: true }];
    const server = fakeServer(
      [200, { status: 'ok', services }],
      [200, { status: 'ok', result: services }]
    );
    const api = createDesignsApi(server.client);

    await expect(api.aiServices(9)).resolves.toEqual(services);
    await expect(api.aiServices(9)).rejects.toThrow('Unexpected answer from /designs/9/ai-services.');
    await expect(api.aiServices('x')).rejects.toThrow(TypeError);
    expect(server.requests().map((request) => request.url))
      .toEqual(['/designs/9/ai-services', '/designs/9/ai-services']);
  });
});

describe('createDesignsApi writes', () => {
  it('creates a design from its document and row fields', async () => {
    const server = fakeServer([200, { status: 'ok', id: 12, warnings: [], caseInputs: { inputs: [] } }]);

    await expect(createDesignsApi(server.client).create(saveFields()))
      .resolves.toEqual({ id: 12, warnings: [], caseInputs: { inputs: [] } });
    expect(server.requests()).toEqual([{
      method: 'POST',
      url: '/designs',
      body: { design: DOCUMENT, caseId: 4, languageCode: 'es_CL', tagIds: [2, 3] }
    }]);
  });

  it('saves with the expected content revision and resolves the new one', async () => {
    const server = fakeServer([200, {
      status: 'ok', message: 'Design updated successfully', warnings: [{ code: 'w' }], caseInputs: null, contentRevision: 8
    }]);

    await expect(createDesignsApi(server.client).update(9, saveFields({ expectedContentRevision: 7 })))
      .resolves.toEqual({
        contentRevision: 8, warnings: [{ code: 'w' }], caseInputs: null, complete: null, completenessErrors: null
      });
    expect(server.requests()).toEqual([{
      method: 'PATCH',
      url: '/designs/9',
      body: { design: DOCUMENT, caseId: 4, languageCode: 'es_CL', tagIds: [2, 3], expectedContentRevision: 7 }
    }]);
  });

  it('leaves the revision out when there is none, and sends the sharing fields given', async () => {
    const server = fakeServer([200, { status: 'ok' }]);

    await expect(createDesignsApi(server.client).update(9, saveFields({
      caseId: null, tagIds: [], expectedContentRevision: null, visibility: 'public'
    }))).resolves.toEqual({
      contentRevision: null, warnings: [], caseInputs: null, complete: null, completenessErrors: null
    });
    expect(server.requests()[0].body).toEqual({
      design: DOCUMENT, caseId: null, languageCode: 'es_CL', tagIds: [], visibility: 'public'
    });
  });

  it('resolves the completeness the save stored (#1559)', async () => {
    const errors = [{ code: 'empty-text', path: '/phases/0/instructions', phaseKey: 'p1' }];
    const server = fakeServer([200, {
      status: 'ok', warnings: [], caseInputs: null, contentRevision: 9, complete: false, completenessErrors: errors
    }]);

    await expect(createDesignsApi(server.client).update(9, saveFields({ expectedContentRevision: 8 })))
      .resolves.toEqual({
        contentRevision: 9, warnings: [], caseInputs: null, complete: false, completenessErrors: errors
      });
  });

  it('refuses a save that would clear the case or the tags', async () => {
    const server = fakeServer();
    const api = createDesignsApi(server.client);

    await expect(api.update(9, { design: DOCUMENT, tagIds: [] })).rejects.toThrow(/caseId/);
    await expect(api.update(9, { design: DOCUMENT, caseId: null })).rejects.toThrow(/tagIds/);
    await expect(api.create({ caseId: null, tagIds: [] })).rejects.toThrow(/document/);
    expect(server.fetch).not.toHaveBeenCalled();
  });

  it('toggles the visibility, archives, duplicates and deletes', async () => {
    const server = fakeServer(
      [200, { status: 'ok', result: { id: 9, visibility: 'public', public: true, caseId: 4 } }],
      [200, { status: 'ok', result: { id: 9, archived: true } }],
      [200, { status: 'ok', id: 13, caseId: 21 }],
      [200, { status: 'ok', message: 'Design deleted successfully' }]
    );
    const api = createDesignsApi(server.client);

    await expect(api.togglePublic(9)).resolves.toEqual({ id: 9, visibility: 'public', public: true, caseId: 4 });
    await expect(api.setArchived(9, true)).resolves.toEqual({ id: 9, archived: true });
    await expect(api.duplicate(9)).resolves.toEqual({ id: 13, caseId: 21 });
    await expect(api.remove(9)).resolves.toBeUndefined();
    expect(server.requests()).toEqual([
      { method: 'PATCH', url: '/designs/9/toggle_public', body: undefined },
      { method: 'PATCH', url: '/designs/9/archive', body: { archived: true } },
      { method: 'POST', url: '/designs/9/duplicate', body: undefined },
      { method: 'DELETE', url: '/designs/9', body: undefined }
    ]);
  });

  it('checks the case inputs of a design being edited', async () => {
    const result = { inputs: [], missing: [], unchecked: [] };
    const server = fakeServer([200, { status: 'ok', result }]);

    await expect(createDesignsApi(server.client).checkCaseInputs({ design: DOCUMENT, caseId: 4, designId: '9' }))
      .resolves.toEqual(result);
    expect(server.requests()[0]).toEqual({
      method: 'POST', url: '/designs/case-inputs', body: { design: DOCUMENT, caseId: 4, designId: 9 }
    });
  });
});

// The bodies the server answers with (backend/helpers/design-update.js,
// design-case-association.js, design-validation.js, design-save.js,
// services/case-input-validation.service.js and
// service-configuration-validation.service.js, controllers/designs.js).
const REFUSALS = [
  {
    call: (api) => api.update(9, saveFields({ expectedContentRevision: 7 })),
    status: 409,
    body: { error: 'The design changed since it was opened.', code: 'DESIGN_CHANGED', contentRevision: 8 },
    expected: { code: DESIGN_REFUSAL_CODES.DESIGN_CHANGED, status: 409, contentRevision: 8 }
  },
  {
    call: (api) => api.update(9, saveFields()),
    status: 409,
    body: { status: 'err', code: 'DESIGN_CASE_LOCKED', message: 'This design has activities.' },
    expected: { code: DESIGN_REFUSAL_CODES.DESIGN_CASE_LOCKED, status: 409 }
  },
  {
    call: (api) => api.remove(9),
    status: 409,
    body: { status: 'err', code: 'DESIGN_IN_USE', message: 'This design is used by an activity.' },
    expected: { code: DESIGN_REFUSAL_CODES.DESIGN_IN_USE, status: 409 }
  },
  {
    call: (api) => api.duplicate(9),
    status: 409,
    body: { status: 'err', code: 'DESIGN_CASE_NOT_IMPORTABLE', message: 'Not importable.' },
    expected: { code: DESIGN_REFUSAL_CODES.DESIGN_CASE_NOT_IMPORTABLE, status: 409 }
  },
  {
    call: (api) => api.togglePublic(9),
    status: 409,
    body: { status: 'err', code: 'CASE_VISIBILITY_REQUIRED', message: 'The case must be public.' },
    expected: { code: DESIGN_REFUSAL_CODES.CASE_VISIBILITY_REQUIRED, status: 409 }
  },
  {
    call: (api) => api.create(saveFields()),
    status: 404,
    body: { status: 'err', code: 'CASE_NOT_AVAILABLE', message: 'The selected case is not available.' },
    expected: { code: DESIGN_REFUSAL_CODES.CASE_NOT_AVAILABLE, status: 404 }
  },
  {
    call: (api) => api.update(9, saveFields()),
    status: 400,
    body: {
      status: 'err',
      code: 'MISSING_CASE_INPUTS',
      message: 'The case has no ready analysis.',
      errors: [{ phaseKey: 'p', serviceId: 's', input: 'claims' }],
      warnings: [{ code: 'w' }]
    },
    expected: {
      code: DESIGN_REFUSAL_CODES.MISSING_CASE_INPUTS,
      status: 400,
      errors: [{ phaseKey: 'p', serviceId: 's', input: 'claims' }],
      warnings: [{ code: 'w' }]
    }
  },
  {
    call: (api) => api.update(9, saveFields()),
    status: 400,
    body: {
      status: 'err',
      code: 'INVALID_SERVICE_CONFIGURATION',
      message: 'Some external service settings are not valid.',
      errors: [{ field: 'maxInterventions' }]
    },
    expected: {
      code: DESIGN_REFUSAL_CODES.INVALID_SERVICE_CONFIGURATION,
      status: 400,
      errors: [{ field: 'maxInterventions' }],
      warnings: []
    }
  },
  {
    call: (api) => api.create(saveFields()),
    status: 400,
    body: {
      status: 'err',
      code: 'INVALID_DESIGN_DOCUMENT',
      message: 'The design is not a valid ethicapp-design/v2 document.',
      errors: [{ code: 'unique-key', path: '/phases/1/key', phaseKey: 'k' }]
    },
    expected: {
      code: DESIGN_REFUSAL_CODES.INVALID_DESIGN_DOCUMENT,
      status: 400,
      errors: [{ code: 'unique-key', path: '/phases/1/key', phaseKey: 'k' }]
    }
  },
  {
    call: (api) => api.update(9, saveFields({ expectedContentRevision: 0 })),
    status: 400,
    body: {
      status: 'err',
      code: 'INVALID_EXPECTED_CONTENT_REVISION',
      message: 'expectedContentRevision must be a positive integer.'
    },
    expected: { code: DESIGN_REFUSAL_CODES.INVALID_EXPECTED_CONTENT_REVISION, status: 400 }
  }
];

describe('designRefusalOf', () => {
  it.each(REFUSALS.map((refusal) => [refusal.expected.code, refusal]))(
    'reads %s with its fields',
    async (code, { call, status, body, expected }) => {
      const server = fakeServer([status, body]);
      const error = await rejectionOf(call(createDesignsApi(server.client)));

      expect(error).toBeInstanceOf(ApiError);
      expect(designRefusalOf(error)).toEqual({ ...expected, message: body.message ?? body.error });
      expect(isDesignRefusal(error, code)).toBe(true);
    }
  );

  it('sends the revision a stale save is refused for', async () => {
    const server = fakeServer([409, { code: 'DESIGN_CHANGED', contentRevision: 8 }]);

    await rejectionOf(createDesignsApi(server.client).update(9, saveFields({ expectedContentRevision: 7 })));
    expect(server.requests()[0].body.expectedContentRevision).toBe(7);
  });

  it('gives null for failures without a known code', async () => {
    const server = fakeServer(
      [404, { status: 'err', message: 'Design not found' }],
      [400, { status: 'err', code: 'SOMETHING_ELSE' }],
      [503, { status: 'unavailable' }]
    );
    const api = createDesignsApi(server.client);

    const missing = await rejectionOf(api.get(9));
    const unknown = await rejectionOf(api.get(9));
    const outage = await rejectionOf(api.get(9));

    expect(missing.status).toBe(404);
    expect(designRefusalOf(missing)).toBeNull();
    expect(designRefusalOf(unknown)).toBeNull();
    expect(outage.kind).toBe(API_ERROR_KINDS.UNAVAILABLE);
    expect(designRefusalOf(outage)).toBeNull();
    expect(designRefusalOf(new Error('DESIGN_CHANGED'))).toBeNull();
    expect(designRefusalOf(null)).toBeNull();
  });
});
