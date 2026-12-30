// The case publication dialog's form (#1553, epic #1505): the case's
// visibility, license and rights, as the AngularJS dialog
// (services/design-publication.service.js, CasePublicationSettingsModalController)
// and its rights editor (components/case-rights-editor.component.js) keep
// them. Plain functions, so the dialog only draws them.

export const VISIBILITY_OPTIONS = Object.freeze([
  Object.freeze({ value: 'private', labelKey: 'visibility_private' }),
  Object.freeze({ value: 'public', labelKey: 'visibility_public' })
]);

export const RIGHTS_STATUS_OPTIONS = Object.freeze([
  Object.freeze({ value: 'own_work', labelKey: 'rights_status_own_work' }),
  Object.freeze({ value: 'open_license', labelKey: 'rights_status_open_license' }),
  Object.freeze({ value: 'used_with_permission', labelKey: 'rights_status_used_with_permission' }),
  Object.freeze({ value: 'commercial_license', labelKey: 'rights_status_commercial_license' }),
  Object.freeze({ value: 'public_domain', labelKey: 'rights_status_public_domain' }),
  Object.freeze({ value: 'unknown', labelKey: 'rights_status_unknown' })
]);

export const DEFAULT_CASE_LICENSE = 'CC-BY-NC-SA-4.0';

/** The form's first values, from GET /cases/:id. */
export function initialSharingForm(caseItem) {
  return {
    visibility: caseItem?.visibility || 'private',
    licenseCode: caseItem?.licenseCode || DEFAULT_CASE_LICENSE,
    attributionText: caseItem?.attributionText || '',
    rightsStatus: caseItem?.rightsStatus || 'own_work',
    licenseNotes: caseItem?.licenseNotes || '',
    permissionStatement: caseItem?.permissionStatement || '',
    commercialSource: caseItem?.commercialSource || ''
  };
}

/**
 * The form after the rights status changes: a commercial or permission
 * status takes its own license code, and an open license keeps a Creative
 * Commons code or takes the default one.
 */
export function withRightsStatus(form, rightsStatus) {
  const next = { ...form, rightsStatus };
  switch (rightsStatus) {
    case 'commercial_license':
      next.licenseCode = 'COMMERCIAL_LICENSE';
      break;
    case 'used_with_permission':
      next.licenseCode = 'USED_WITH_PERMISSION';
      break;
    case 'open_license':
      next.licenseCode = form.licenseCode?.startsWith('CC-') ? form.licenseCode : DEFAULT_CASE_LICENSE;
      break;
    default:
      break;
  }
  return next;
}

/** The required fields left empty, by name. */
export function missingSharingFields(form) {
  return ['visibility', 'rightsStatus', 'licenseCode'].filter((field) => !form[field]);
}

/** Whether saving the form publishes the case: public, with a license. */
export function publishesCase(form) {
  return form.visibility === 'public' && Boolean(form.licenseCode);
}
