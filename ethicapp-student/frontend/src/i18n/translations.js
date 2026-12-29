import { mergeCatalogs } from '@ethicapp/shared/i18n/catalogs.js';
import { COMPONENT_CATALOGS } from '@ethicapp/shared/i18n/componentCatalogs.js';
import enUS from './locales/en_US.js';
import esCL from './locales/es_CL.js';
import { SUPPORTED_LOCALES } from './languages.js';

// Each locale's catalog over the shared components' texts
// (frontend-shared/i18n/componentCatalogs.js): the participant item views
// read theirs from there only (#1551).
const translations = {
  [SUPPORTED_LOCALES.EN_US]: mergeCatalogs(COMPONENT_CATALOGS.en_US, enUS),
  [SUPPORTED_LOCALES.ES_CL]: mergeCatalogs(COMPONENT_CATALOGS.es_CL, esCL)
};

export default translations;
