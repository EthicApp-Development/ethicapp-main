// The endpoints the Caso tab reads (#1530).
import { describe, expect, it, vi } from 'vitest';
import { createTabsApi } from '../tabsApi.js';

function apiAnswering(body) {
  return { get: vi.fn(async () => body) };
}

describe('createTabsApi', () => {
  it('reads a case with its document', async () => {
    const found = { id: 5, title: 'Caso', pdfPath: '/uploads/cases/5.pdf' };
    const api = apiAnswering({ status: 'ok', result: found });

    await expect(createTabsApi(api).caseById('5')).resolves.toEqual(found);
    expect(api.get).toHaveBeenCalledWith('/cases/5');
  });

  it('rejects an answer without a case, and an id that is not one', async () => {
    const api = apiAnswering({ status: 'ok', result: null });

    await expect(createTabsApi(api).caseById(5)).rejects.toThrow('Unexpected answer from /cases/5.');
    await expect(createTabsApi(api).caseById('5/../x')).rejects.toThrow(TypeError);
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('reads where the rendering of a case\'s PDF stands', async () => {
    const api = apiAnswering({ status: 'ok', result: { caseId: 5, documentProcessing: { status: 'processing' } } });

    await expect(createTabsApi(api).caseDocumentProcessing(5)).resolves.toEqual({ status: 'processing' });
    expect(api.get).toHaveBeenCalledWith('/cases/5/document-processing');
  });

  it('gives null for a case without a render job', async () => {
    const api = apiAnswering({ status: 'ok', result: { caseId: 5, documentProcessing: null } });

    await expect(createTabsApi(api).caseDocumentProcessing(5)).resolves.toBeNull();
  });
});
