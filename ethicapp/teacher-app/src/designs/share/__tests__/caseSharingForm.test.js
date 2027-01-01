import { describe, expect, it } from 'vitest';
import {
  initialSharingForm,
  missingSharingFields,
  publishesCase,
  withRightsStatus
} from '../caseSharingForm.js';
import { isCaseReadyForPublicDesign } from '../designPublication.js';

describe('the case sharing form', () => {
  it('starts from the case, with the default license and rights', () => {
    expect(initialSharingForm({ visibility: 'private' })).toEqual({
      visibility: 'private',
      licenseCode: 'CC-BY-NC-SA-4.0',
      attributionText: '',
      rightsStatus: 'own_work',
      licenseNotes: '',
      permissionStatement: '',
      commercialSource: ''
    });
  });

  it('takes the license a rights status implies', () => {
    const form = initialSharingForm({ licenseCode: 'CC-BY-4.0' });

    expect(withRightsStatus(form, 'commercial_license').licenseCode).toBe('COMMERCIAL_LICENSE');
    expect(withRightsStatus(form, 'used_with_permission').licenseCode).toBe('USED_WITH_PERMISSION');
    expect(withRightsStatus(form, 'open_license').licenseCode).toBe('CC-BY-4.0');
    expect(withRightsStatus({ ...form, licenseCode: 'COMMERCIAL_LICENSE' }, 'open_license').licenseCode)
      .toBe('CC-BY-NC-SA-4.0');
    expect(withRightsStatus(form, 'public_domain').licenseCode).toBe('CC-BY-4.0');
  });

  it('publishes only a public case with a license', () => {
    expect(publishesCase({ visibility: 'public', licenseCode: 'CC-BY-4.0' })).toBe(true);
    expect(publishesCase({ visibility: 'private', licenseCode: 'CC-BY-4.0' })).toBe(false);
    expect(missingSharingFields({ visibility: 'public', rightsStatus: '', licenseCode: '' }))
      .toEqual(['rightsStatus', 'licenseCode']);
  });

  it('lets a design without a case, or with a public licensed one, be shared', () => {
    expect(isCaseReadyForPublicDesign(null)).toBe(true);
    expect(isCaseReadyForPublicDesign({ visibility: 'public', licenseCode: 'CC-BY-4.0' })).toBe(true);
    expect(isCaseReadyForPublicDesign({ visibility: 'public', licenseCode: '' })).toBe(false);
    expect(isCaseReadyForPublicDesign({ visibility: 'private', licenseCode: 'CC-BY-4.0' })).toBe(false);
  });
});
