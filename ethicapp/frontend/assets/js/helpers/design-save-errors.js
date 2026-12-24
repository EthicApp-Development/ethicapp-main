// Translation key for a failed design save. A launched design is saved like
// any other (#1368), so no save answers 409 DESIGN_LOCKED any more.
// - 400 INVALID_SERVICE_CONFIGURATION: an external service setting does not
//   match the service's capability descriptor (#731);
// - 404 CASE_NOT_AVAILABLE: the selected case can no longer be associated
//   (#924);
// - 400 INVALID_DESIGN_DOCUMENT: the document is not a well-formed
//   ethicapp-design/v2 document (#1325); the server checks phase durations
//   there too (#1107);
// - 400 MISSING_CASE_INPUTS: a service needs a case analysis that is not
//   ready (#1220);
// - 409 DESIGN_CASE_LOCKED: the design has activities, so its case and
//   language cannot change (epic #1364);
// - 409 DESIGN_CHANGED: the design changed since the editor loaded it, for
//   instance by a change carried from an activity, and nothing was saved
//   (#1438);
// - anything else is a generic failure.
export function designSaveErrorMessageKey(error) {
    const code = error?.data?.code;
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
    if (isDesignCaseLockedError(error)) {
        return "save_design_case_locked";
    }
    if (isDesignChangedError(error)) {
        return "save_design_changed";
    }

    return "save_design_failure";
}

// Whether the save was refused because of its case (#924): the case does not
// exist, was archived, or is another teacher's private case. The editor then
// clears the case, so the teacher can pick another one or save without one.
export function isCaseNotAvailableError(error) {
    return error?.status === 404 && error?.data?.code === "CASE_NOT_AVAILABLE";
}

// Whether the save was refused because it changed the case or the language
// of a design that has activities (epic #1364): activities read both from the
// design, so they stay as they are. The editor then shows them read-only, as
// they were stored.
export function isDesignCaseLockedError(error) {
    return error?.status === 409 && error?.data?.code === "DESIGN_CASE_LOCKED";
}

// Whether the save was refused because the design changed since the editor
// loaded it (#1438): another tab, another teacher, or a change carried from
// an activity raised its content revision. Nothing was saved; the editor
// offers to reload the stored design, and never overwrites it.
export function isDesignChangedError(error) {
    return error?.status === 409 && error?.data?.code === "DESIGN_CHANGED";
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
