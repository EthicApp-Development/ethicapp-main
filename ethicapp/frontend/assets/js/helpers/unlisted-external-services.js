// The AI services a design phase enables that this installation does not
// register (#1413). A phase keeps every id in
// `externalServices.enabledServiceIds`, also those the catalog of
// GET /external-services does not return: development adapters, which no
// deployment registers, a design imported or copied from another
// installation, or an adapter removed since. The design editor lists them
// after the catalog's services, labeled by id, so the teacher can remove them.

import { normalizeExternalServicesConfig } from "./phase-external-services.js";

/**
 * The ids the phase enables that `catalogServices` does not list, in the
 * phase's order and without repeats.
 *
 * @param {object} phase A design phase.
 * @param {Array<{ id: string }>|null} catalogServices The installation's
 *   services; null while the catalog is unknown (not loaded, or it failed),
 *   when no id can be called unlisted.
 * @returns {string[]}
 */
export function unlistedServiceIds(phase, catalogServices) {
    if (!Array.isArray(catalogServices)) {
        return [];
    }
    const enabledServiceIds = phase?.externalServices?.enabledServiceIds;
    if (!Array.isArray(enabledServiceIds)) {
        return [];
    }
    const listed = new Set(catalogServices.map(service => service?.id));
    const unlisted = enabledServiceIds.filter(serviceId =>
        typeof serviceId === "string" && serviceId !== "" && !listed.has(serviceId));
    return [...new Set(unlisted)];
}

/**
 * Whether the phase shows its AI services section: when the installation
 * offers services, or when the phase enables ids it does not list, so the
 * teacher can remove them.
 */
export function showsExternalServicesSection(phase, catalogServices) {
    return (Array.isArray(catalogServices) && catalogServices.length > 0)
        || unlistedServiceIds(phase, catalogServices).length > 0;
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
