// The claim typology's analysis input for a converted design, as saving the
// design computes it (epic #1321, decision G, #1350): the claim typology
// adapter's designAnalysisInput, with the design's case and the evidence
// inventory read through the script's store, and the units the external
// services registry selects under the current AI service policy. Reading the
// policy and the AI Additions connection calls no service: no generation is
// requested and nothing is sent.
import {
    designAnalysisInput,
} from "../../external-services/adapters/case-analyst-claim-typology.adapter.js";
import { buildDesignAnalysisInput } from "../../helpers/design-analysis-input-helper.js";

/**
 * The application's external services registry, initialized: the catalog and
 * the adapters' subscriptions, which make no outbound call. Imported when
 * first needed, since it loads every adapter.
 */
export async function loadExternalServicesRegistry() {
    const { default: registry } = await import("../../services/external-services.service.js");
    await registry.initialize();
    return registry;
}

/**
 * @param {object} options
 * @param {{ loadDesignCase: Function, getCaseAnalysis: Function }} options.store
 * @param {() => Promise<object>} [options.loadRegistry] Called once, when the
 *   first input is computed.
 * @param {Function} [options.buildInput] The adapter's designAnalysisInput.
 * @returns {(args: { design: object, caseId: number|null })
 *     => Promise<{ input: object, hash: string }|null>}
 */
export function createClaimTypologyInput({
    store,
    loadRegistry = loadExternalServicesRegistry,
    buildInput = designAnalysisInput,
}) {
    let registry = null;
    return async ({ design, caseId }) => {
        const designCase = await store.loadDesignCase(caseId);
        if (!designCase) {
            return null;
        }
        registry ??= loadRegistry();
        const services = await registry;
        return buildDesignAnalysisInput(
            args => buildInput(args, { registry: services, getAnalysis: store.getCaseAnalysis }),
            { design, designCase },
        );
    };
}
