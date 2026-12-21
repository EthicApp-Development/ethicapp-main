// Translation key for a failed design save:
// - 409 DESIGN_LOCKED: the design is used by an activity (#730);
// - 400 INVALID_SERVICE_CONFIGURATION: an external service setting does not
//   match the service's capability descriptor (#731);
// - 404 CASE_NOT_AVAILABLE: the selected case can no longer be associated
//   (#924);
// - 400 INVALID_DESIGN_DOCUMENT: the document is not a well-formed
//   ethicapp-design/v2 document (#1325); the server checks phase durations
//   there too (#1107);
// - 400 MISSING_CASE_INPUTS: a service needs a case analysis that is not
//   ready (#1220);
// - anything else is a generic failure.
export function designSaveErrorMessageKey(error) {
    const code = error?.data?.code;
    if (error?.status === 409 && code === "DESIGN_LOCKED") {
        return "save_design_locked";
    }
    if (error?.status === 400 && code === "INVALID_SERVICE_CONFIGURATION") {
        return "save_design_invalid_service_settings";
    }
    if (isInvalidDesignDocumentError(error)) {
        return "save_design_invalid_document";
    }
    if (isMissingCaseInputsSaveError(error)) {
        return "save_design_missing_case_inputs";
    }
    if (isCaseNotAvailableError(error)) {
        return "save_design_case_not_available";
    }

    return "save_design_failure";
}

// Whether the save was refused because of its case (#924): the case does not
// exist, was archived, or is another teacher's private case. The editor then
// clears the case, so the teacher can pick another one or save without one.
export function isCaseNotAvailableError(error) {
    return error?.status === 404 && error?.data?.code === "CASE_NOT_AVAILABLE";
}

// Whether the save was refused because a service of the design needs a case
// analysis that is not ready (#1220). The editor then shows the errors next
// to each service's configuration.
export function isMissingCaseInputsSaveError(error) {
    return error?.status === 400 && error?.data?.code === "MISSING_CASE_INPUTS";
}

// Whether the save was refused because the document is not a well-formed
// ethicapp-design/v2 document (#1325). The editor then lists the errors the
// server sent (`errors`, each `{ code, path, phaseKey?, itemKey? }`) as the
// reasons the save failed (#1329).
export function isInvalidDesignDocumentError(error) {
    return error?.status === 400 && error?.data?.code === "INVALID_DESIGN_DOCUMENT";
}

// The shape errors of a refused save, or an empty list.
export function invalidDesignDocumentErrors(error) {
    const errors = isInvalidDesignDocumentError(error) ? error.data.errors : null;
    return Array.isArray(errors) ? errors : [];
}
