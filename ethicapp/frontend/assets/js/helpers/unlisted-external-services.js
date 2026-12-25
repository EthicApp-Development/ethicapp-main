// The AI services a design phase enables that this installation does not
// register (#1413, #1458). A phase keeps every id in
// `externalServices.enabledServiceIds`, also those no adapter of this
// installation registers: development adapters, which no deployment
// registers, a design imported or copied from another installation, or an
// adapter removed since. The design editor lists them after the catalog's
// services, labeled by id, so the teacher can remove them.
//
// A registered service that is not usable now (its AI Additions services not
// allowed or its adapter disabled by the AI service policy, or no readable AI
// Additions connection) is not unlisted: GET /external-services leaves it
// out, and the editor neither shows nor drops it, so saving keeps it with its
// settings for when it is usable again. The registered ids come from
// GET /external-services/registered-ids.

import { normalizeExternalServicesConfig } from "./phase-external-services.js";

/**
 * The ids the phase enables that `registeredServiceIds` does not hold, in the
 * phase's order and without repeats.
 *
 * @param {object} phase A design phase.
 * @param {string[]|null} registeredServiceIds The ids of every service the
 *   installation registers; null while they are unknown (not loaded, or the
 *   request failed), when no id can be called unlisted.
 * @returns {string[]}
 */
export function unlistedServiceIds(phase, registeredServiceIds) {
    if (!Array.isArray(registeredServiceIds)) {
        return [];
    }
    const enabledServiceIds = phase?.externalServices?.enabledServiceIds;
    if (!Array.isArray(enabledServiceIds)) {
        return [];
    }
    const registered = new Set(registeredServiceIds);
    const unlisted = enabledServiceIds.filter(serviceId =>
        typeof serviceId === "string" && serviceId !== "" && !registered.has(serviceId));
    return [...new Set(unlisted)];
}

/**
 * Whether the phase shows its AI services section: when the installation
 * offers services (`catalogServices`, the usable ones), or when the phase
 * enables ids it does not register, so the teacher can remove them.
 */
export function showsExternalServicesSection(phase, catalogServices, registeredServiceIds) {
    return (Array.isArray(catalogServices) && catalogServices.length > 0)
        || unlistedServiceIds(phase, registeredServiceIds).length > 0;
}

/**
 * Removes a service from the phase: its id from `enabledServiceIds`, every
 * occurrence, and its entry from `configurations`. Unlike turning off a
 * listed service, which keeps its settings for when it is turned on again,
 * an unlisted service cannot be turned on again from the editor.
 */
export function removeExternalService(phase, serviceId) {
    const externalServices = normalizeExternalServicesConfig(phase);
    const enabledServiceIds = externalServices.enabledServiceIds;
    for (let index = enabledServiceIds.length - 1; index >= 0; index -= 1) {
        if (enabledServiceIds[index] === serviceId) {
            enabledServiceIds.splice(index, 1);
        }
    }
    delete externalServices.configurations[serviceId];
    return externalServices;
}
