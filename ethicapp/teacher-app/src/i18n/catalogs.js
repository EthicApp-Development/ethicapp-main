// The teacher app's catalogs (#1509): the AngularJS app's own JSON files
// (ethicapp/frontend/assets/locales/), bundled at build time so that the first
// render needs no request. They stay the single source of truth for both
// frontends during the migration; keys are flat and use `{{name}}`
// placeholders, which the shared translator fills.
//
// Each locale also holds the shared components' texts (`sessionDetail.`,
// frontend-shared/i18n/componentCatalogs.js), under the teacher keys. A key
// missing from es_CL shows the en_US text, as angular-translate's
// fallbackLanguage does.
import { mergeCatalogs } from '@ethicapp/shared/i18n/catalogs.js';
import { COMPONENT_CATALOGS } from '@ethicapp/shared/i18n/componentCatalogs.js';
import { SUPPORTED_LOCALES } from '@ethicapp/shared/i18n/locales.js';
import enUS from '@ethicapp/teacher-locales/en_US.json';
import esCL from '@ethicapp/teacher-locales/es_CL.json';

/** The JSON files as AngularJS reads them, by locale. */
export const TEACHER_SOURCE_CATALOGS = Object.freeze({
  [SUPPORTED_LOCALES.EN_US]: enUS,
  [SUPPORTED_LOCALES.ES_CL]: esCL
});

/**
 * What the translator reads, by locale: each locale's teacher catalog over the
 * shared components' catalog, and es_CL over en_US.
 * @param {{ en_US: object, es_CL: object }} sourceCatalogs
 * @param {{ en_US: object, es_CL: object }} [componentCatalogs]
 */
export function buildTeacherCatalogs(sourceCatalogs, componentCatalogs = COMPONENT_CATALOGS) {
  const english = mergeCatalogs(componentCatalogs.en_US, sourceCatalogs.en_US);

  return Object.freeze({
    [SUPPORTED_LOCALES.EN_US]: english,
    [SUPPORTED_LOCALES.ES_CL]: mergeCatalogs(english, componentCatalogs.es_CL, sourceCatalogs.es_CL)
  });
}

/** What the translator reads, by locale. */
export const TEACHER_CATALOGS = buildTeacherCatalogs(TEACHER_SOURCE_CATALOGS);
