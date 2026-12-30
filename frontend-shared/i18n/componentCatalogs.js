// The texts of the shared components (#1509): `RichText`, `VideoFacade`,
// `CaseDocumentViewer`, `CaseMaterial`, the participant item views of
// participant-items/ (#1551) and the chat's messages of participant-phase/
// (#1560) read these keys, under `sessionDetail.`, the group where the
// student app first kept them; the phase timer of participant-phase/ reads
// the `phaseTimer.` group, which moved here whole (#1560).
//
// Each app merges these under its own catalogs (mergeCatalogs in
// catalogs.js), as the teacher app (ethicapp/teacher-app/src/i18n/) and the
// student app (ethicapp-student/frontend/src/i18n/translations.js) do. The
// student app's catalogs still hold their own copy of the texts of the
// components shared before #1551, and of the keys its own views also use.
// `__tests__/componentCatalogs.node-test.mjs` checks that every key a shared
// file uses is here in both locales.
import { SUPPORTED_LOCALES } from './locales.js';

const enUS = {
  sessionDetail: {
    // The participant item views (participant-items/, #1551).
    chatAnonymousAuthor: 'Anonymous teammate',
    chatPeerAuthor: 'Teammate',
    externalResponseProcessingButton: 'Waiting for external feedback...',
    instructionsLabel: 'Instructions',
    itemUnavailable: 'This item cannot be shown in this version of the app.',
    justificationLabel: 'Written justification',
    justificationPlaceholder: 'Write your justification here',
    justificationWordCountLabel: 'Current words',
    justificationWordMinimumLabel: 'Minimum words',
    phaseN: 'Phase',
    previousResponsesDescription: 'These are responses submitted by your group in earlier phases.',
    previousResponsesEmpty: 'No responses are available for this item.',
    previousResponsesLoading: 'Loading previous phase responses...',
    previousResponsesNoJustification: 'No written justification.',
    previousResponsesOwnLabel: 'Your response',
    previousResponsesSelectionLabel: 'Selected value',
    previousResponsesTitle: 'Responses from previous phases',
    submitResponse: 'Submit response',
    submittingResponse: 'Submitting...',
    // The chat's messages and the phase timer (participant-phase/, #1560).
    argumentTutorTitle: 'Argument tutor',
    chatExternalAgentAuthor: 'External agent',
    chatReply: 'Reply',
    chatTeacherAuthor: 'Teacher',
    chatYouAuthor: 'You',
    // The components shared before #1551.
    attachedDocumentList: 'Attached documents',
    attachedDocumentTypeDocument: 'Google Docs document',
    attachedDocumentTypeFile: 'Google Drive file',
    attachedDocumentTypePdf: 'PDF file',
    attachedDocumentTypePresentation: 'Google Slides presentation',
    attachedDocumentTypeSpreadsheet: 'Google Sheets spreadsheet',
    attachedDocumentUnavailable: 'Document not available',
    attachedDocumentUnverified: 'This document could not be verified right now.',
    caseDocumentPageAlt: 'Case document page {{page}}',
    caseDocumentPageLabel: 'Page {{page}}',
    caseDocumentProcessing: 'The case document is being processed.',
    caseDocumentProcessingFailed: 'The case document could not be processed.',
    caseMaterialHeading: 'Complementary material',
    caseMaterialMetadataMissing: 'The details of this video could not be loaded from YouTube. You can watch it on YouTube.',
    caseMaterialShowLess: 'Show less',
    caseMaterialShowMore: 'Show more',
    caseTab: 'Case',
    caseViewerHint: 'If the document does not load correctly, open the PDF in a new tab.',
    linkOpensInNewTab: 'opens in a new tab',
    openCaseInNewTab: 'Open in new tab',
    videoNotAvailable: 'Video not available',
    videoOpenOnYoutube: 'Open on YouTube',
    videoPlay: 'Play video: {{title}}',
    videoSource: 'YouTube',
    videoUntitled: 'Video'
  },
  phaseTimer: {
    timeLeft: 'Time left',
    lastMinute: 'Less than a minute left. Submit your answer.',
    advancing: "Time's up. Moving to the next phase…",
    timeUp: "Time's up. Your teacher will say when to move on.",
    extended: 'Your teacher added time',
    announceFiveMinutes: '5 minutes left.',
    announceNewPhase: 'A new phase started. Time left: {{time}}.',
    announceRestarted: 'The phase started again. Time left: {{time}}.',
    announceExtended: 'Your teacher added time. Time left: {{time}}.',
    hour: 'hour',
    hours: 'hours',
    minute: 'minute',
    minutes: 'minutes',
    second: 'second',
    seconds: 'seconds',
    and: 'and'
  }
};

const esCL = {
  sessionDetail: {
    // The participant item views (participant-items/, #1551).
    chatAnonymousAuthor: 'Integrante anónimo',
    chatPeerAuthor: 'Integrante',
    externalResponseProcessingButton: 'Esperando retroalimentación externa...',
    instructionsLabel: 'Instrucciones',
    itemUnavailable: 'Este ítem no se puede mostrar en esta versión de la aplicación.',
    justificationLabel: 'Justificación escrita',
    justificationPlaceholder: 'Escribe tu justificación aquí',
    justificationWordCountLabel: 'Palabras actuales',
    justificationWordMinimumLabel: 'Mínimo de palabras',
    phaseN: 'Fase',
    previousResponsesDescription: 'Estas son respuestas enviadas por tu grupo en fases anteriores.',
    previousResponsesEmpty: 'No hay respuestas disponibles para este ítem.',
    previousResponsesLoading: 'Cargando respuestas de fases anteriores...',
    previousResponsesNoJustification: 'Sin justificación escrita.',
    previousResponsesOwnLabel: 'Tu respuesta',
    previousResponsesSelectionLabel: 'Valor seleccionado',
    previousResponsesTitle: 'Respuestas de fases anteriores',
    submitResponse: 'Enviar respuesta',
    submittingResponse: 'Enviando...',
    // The chat's messages and the phase timer (participant-phase/, #1560).
    argumentTutorTitle: 'Tutor de argumentación',
    chatExternalAgentAuthor: 'Agente externo',
    chatReply: 'Responder',
    chatTeacherAuthor: 'Docente',
    chatYouAuthor: 'Tú',
    // The components shared before #1551.
    attachedDocumentList: 'Documentos anexos',
    attachedDocumentTypeDocument: 'Documento de Google Docs',
    attachedDocumentTypeFile: 'Archivo de Google Drive',
    attachedDocumentTypePdf: 'Archivo PDF',
    attachedDocumentTypePresentation: 'Presentación de Google Slides',
    attachedDocumentTypeSpreadsheet: 'Hoja de cálculo de Google Sheets',
    attachedDocumentUnavailable: 'Documento no disponible',
    attachedDocumentUnverified: 'No se pudo verificar este documento en este momento.',
    caseDocumentPageAlt: 'Página {{page}} del documento del caso',
    caseDocumentPageLabel: 'Página {{page}}',
    caseDocumentProcessing: 'El documento del caso se está procesando.',
    caseDocumentProcessingFailed: 'No se pudo procesar el documento del caso.',
    caseMaterialHeading: 'Material complementario',
    caseMaterialMetadataMissing: 'No se pudieron cargar los datos de este video desde YouTube. Puedes verlo en YouTube.',
    caseMaterialShowLess: 'Ver menos',
    caseMaterialShowMore: 'Ver más',
    caseTab: 'Caso',
    caseViewerHint: 'Si el documento no carga correctamente, abre el PDF en una pestaña nueva.',
    linkOpensInNewTab: 'se abre en una pestaña nueva',
    openCaseInNewTab: 'Abrir en nueva pestaña',
    videoNotAvailable: 'Video no disponible',
    videoOpenOnYoutube: 'Abrir en YouTube',
    videoPlay: 'Reproducir video: {{title}}',
    videoSource: 'YouTube',
    videoUntitled: 'Video'
  },
  phaseTimer: {
    timeLeft: 'Tiempo restante',
    lastMinute: 'Queda menos de 1 minuto. Envía tu respuesta.',
    advancing: 'Tiempo cumplido. Pasando a la siguiente fase…',
    timeUp: 'Tiempo cumplido. El docente indicará cuándo continuar.',
    extended: 'El docente agregó tiempo',
    announceFiveMinutes: 'Quedan 5 minutos.',
    announceNewPhase: 'Comenzó una nueva fase. Tiempo restante: {{time}}.',
    announceRestarted: 'La fase comenzó de nuevo. Tiempo restante: {{time}}.',
    announceExtended: 'El docente agregó tiempo. Tiempo restante: {{time}}.',
    hour: 'hora',
    hours: 'horas',
    minute: 'minuto',
    minutes: 'minutos',
    second: 'segundo',
    seconds: 'segundos',
    and: 'y'
  }
};

/** The shared components' catalogs, by locale. */
export const COMPONENT_CATALOGS = Object.freeze({
  [SUPPORTED_LOCALES.EN_US]: enUS,
  [SUPPORTED_LOCALES.ES_CL]: esCL
});
