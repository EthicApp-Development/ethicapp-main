// The design viewer's small readers (#1554): the services reads its phases
// share, and what the claim typology panel makes of a refused generation,
// a stance and a time.
import { describe, expect, it, vi } from 'vitest';
import { generateRefusalOutcome, formatGeneratedAt, stanceBadgeClass } from '../typology/typologyView.js';
import { createViewerServicesApi } from '../viewerServicesApi.js';
import { refusal } from './viewerTestSupport.jsx';

describe('createViewerServicesApi', () => {
  it('reads the listing and each configuration once per language', async () => {
    const api = {
      catalog: vi.fn(async ({ locale }) => [{ id: `listed-${locale}` }]),
      instanceConfiguration: vi.fn(async (serviceId) => ({ serviceId, available: true }))
    };
    const services = createViewerServicesApi(api);

    await services.externalServices('es_CL');
    expect(await services.externalServices('es_CL')).toEqual([{ id: 'listed-es_CL' }]);
    await services.externalServices('en_US');
    await services.instanceConfiguration('tutor', 'es_CL');
    await services.instanceConfiguration('tutor', 'es_CL');

    expect(api.catalog).toHaveBeenCalledTimes(2);
    expect(api.catalog).toHaveBeenCalledWith({ locale: 'en_US' });
    expect(api.instanceConfiguration).toHaveBeenCalledTimes(1);
    expect(api.instanceConfiguration).toHaveBeenCalledWith('tutor', { locale: 'es_CL' });
  });

  it('does not keep a failed read', async () => {
    const api = {
      catalog: vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue([]),
      instanceConfiguration: vi.fn()
    };
    const services = createViewerServicesApi(api);

    await expect(services.externalServices('es_CL')).rejects.toThrow('down');
    await expect(services.externalServices('es_CL')).resolves.toEqual([]);
    expect(api.catalog).toHaveBeenCalledTimes(2);
  });
});

describe('generateRefusalOutcome', () => {
  it('reads the generate route\'s refusals as the AngularJS client did', () => {
    expect(generateRefusalOutcome(refusal(409, 'DESIGN_ANALYSIS_PROCESSING'))).toBe('busy');
    expect(generateRefusalOutcome(refusal(409, 'DESIGN_ANALYSIS_NOT_APPLICABLE'))).toBe('not-applicable');
    expect(generateRefusalOutcome(refusal(409, 'DESIGN_CHANGED'))).toBe('changed');
    expect(generateRefusalOutcome(refusal(503, 'DESIGN_ANALYSIS_SERVICE_DISABLED'))).toBe('disabled');
    expect(generateRefusalOutcome(refusal(409, 'SOMETHING_ELSE'))).toBe('busy');
    expect(generateRefusalOutcome(refusal(503, null))).toBe('disabled');
    expect(generateRefusalOutcome(refusal(500, null))).toBe('error');
    expect(generateRefusalOutcome(new Error('network'))).toBe('error');
  });
});

describe('the typology\'s texts', () => {
  it('draws stances as Bootstrap 5 badges', () => {
    expect(stanceBadgeClass({ labelClass: 'label-success' })).toBe('badge text-bg-success');
    expect(stanceBadgeClass({ labelClass: 'label-warning' })).toBe('badge text-bg-warning');
    expect(stanceBadgeClass({ labelClass: 'label-default' })).toBe('badge text-bg-secondary');
  });

  it('writes when it was generated as yyyy-MM-dd HH:mm', () => {
    expect(formatGeneratedAt('2026-12-20T09:05:00')).toBe('2026-12-20 09:05');
    expect(formatGeneratedAt(null)).toBe('');
    expect(formatGeneratedAt('nope')).toBe('');
  });
});
