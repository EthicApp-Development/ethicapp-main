import externalServicesRegistry from "../services/external-services.service.js";
import { HOOK_CONTEXT_VERSION } from "../external-services/hook-contexts.js";
import { getPhaseExternalServices } from "./designs-helper.js";
import { PHASE_HOOKS, phaseHookContext } from "./hook-dispatch-contexts.js";

// Hooks the registry must receive even when the phase enables no service, or
// its design cannot be read: they also close the phase's room jobs (#833).
const FINALIZING_HOOKS = new Set(["phase-ended"]);

/**
 * Dispatches a phase hook to the services the phase enables, each with the
 * configuration the design stores for it in that phase (#734). The design is
 * read now, so handlers see what it holds when the hook fires. Handlers also
 * receive the activity's locale as `context.locale` (`es_CL`, `en_US`; #1124)
 * when the phase's services could be read.
 *
 * Every context is a v2 hook context (epic #1364, #1376;
 * external-services/hook-contexts.js). For the phase hooks (PHASE_HOOKS of
 * helpers/hook-dispatch-contexts.js) the caller passes the ids, `{ sessionId,
 * phaseId, startedPhaseId, endedPhaseId }`, and the context is built here
 * from the activity's design snapshot (phaseHookContext()). For the other
 * hooks the caller passes the context it built from the rows it wrote.
 *
 * A phase hook whose context cannot be built is not dispatched (the error
 * propagates), except `phase-ended`, which still reaches the registry with
 * no service so that it closes the phase's room jobs.
 *
 * @param {string} hookName
 * @param {object} context hook context, or the ids of a phase hook;
 *     `context.phaseId` selects the phase
 * @returns {Promise<PromiseSettledResult[]>} one outcome per handler run
 */
export async function dispatchPhaseHook(hookName, context, {
    registry = externalServicesRegistry,
    loadPhaseExternalServices = getPhaseExternalServices,
    buildPhaseHookContext = phaseHookContext,
} = {}) {
    const finalizing = FINALIZING_HOOKS.has(hookName);
    let phaseServices;
    try {
        phaseServices = await loadPhaseExternalServices(context.phaseId);
    } catch (error) {
        if (!finalizing) {
            throw error;
        }
        console.error(`[external-services] Could not read the services of phase ${context.phaseId}; `
            + `${hookName} only closes its room jobs.`, error);
        phaseServices = { enabledServiceIds: [], configurations: {} };
    }

    const { enabledServiceIds, configurations, locale } = phaseServices;
    if (enabledServiceIds.length === 0 && !finalizing) {
        return [];
    }

    let builtContext = context;
    const needsBuilding = enabledServiceIds.length > 0 && PHASE_HOOKS.includes(hookName)
        && context?.contextVersion !== HOOK_CONTEXT_VERSION;
    if (needsBuilding) {
        try {
            builtContext = await buildPhaseHookContext(hookName, context);
        } catch (error) {
            if (!finalizing) {
                throw error;
            }
            console.error(`[external-services] Could not build the ${hookName} context of phase `
                + `${context.phaseId}; it only closes its room jobs.`, error);
            return registry.dispatchHook(hookName, context, {
                enabledServiceIds:     [],
                serviceConfigurations: {},
            });
        }
    }

    const hookContext = locale ? { ...builtContext, locale } : builtContext;
    return registry.dispatchHook(hookName, hookContext, {
        enabledServiceIds,
        serviceConfigurations: configurations,
    });
}
