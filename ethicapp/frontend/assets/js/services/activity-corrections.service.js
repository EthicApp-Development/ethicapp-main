import { requestFailure } from "../helpers/correction-outcomes.js";

// The teacher UI's client for the corrections of a running activity (epic
// #1414, #1423): the routes of controllers/activities/corrections.js, whose
// JSDoc documents each body and answer, and the corrections history
// (controllers/activities/correction-history.js, wave 4 contract 25). Only
// the activity's teacher may call them. The restart of the phase in progress
// is ActivityStateService.restartPhase, which follows the phase clock.
//
// Every method resolves `{ ok: true, status, data }` with the server's answer,
// or `{ ok: false, status, code, data }` for a refusal (status 0 when the
// request did not reach the server). None throws.

function phaseReference(phaseRef) {
    return encodeURIComponent(String(phaseRef));
}

export function ActivityCorrectionsService($http) {
    async function send(method, url, body) {
        try {
            const response = body === undefined
                ? await $http[method](url)
                : await $http[method](url, body);
            return {
                ok:     true,
                status: response?.status ?? 200,
                code:   null,
                data:   response?.data ?? null,
            };
        } catch (error) {
            return requestFailure(error);
        }
    }

    return {
        /**
         * A text correction of a started phase's item instance: a new
         * revision with its reason (PATCH /activities/:sid/items/:id).
         * @param {number} sessionId
         * @param {number} itemInstanceId
         * @param {{ definition: Object, reason?: string|null, applyToDesign?: boolean }} body
         */
        correctItemInstance(sessionId, itemInstanceId, { definition, reason = null,
            applyToDesign = false }) {
            return send("patch",
                `/activities/${sessionId}/items/${encodeURIComponent(itemInstanceId)}`,
                { definition, reason, applyToDesign: applyToDesign === true });
        },

        /**
         * A text correction of an item of a phase not started yet, in the
         * snapshot only (PATCH /activities/:sid/phases/:phase/items/:key).
         * The server stores no reason for it, so none is sent.
         * @param {number} sessionId
         * @param {string|number} phaseRef The snapshot phase's key.
         * @param {string} itemKey
         * @param {{ definition: Object, applyToDesign?: boolean }} body
         */
        correctSnapshotItem(sessionId, phaseRef, itemKey, { definition, applyToDesign = false }) {
            return send("patch",
                `/activities/${sessionId}/phases/${phaseReference(phaseRef)}/items/`
                    + encodeURIComponent(itemKey),
                { definition, applyToDesign: applyToDesign === true });
        },

        /**
         * A structural correction: the phase's whole item list
         * (PUT /activities/:sid/phases/:phase/items). `restart` is true only
         * once the teacher confirmed the restart of the phase in progress;
         * with it, `expectedStartedAt` is the phase's start the teacher saw,
         * so a phase restarted meanwhile is refused with 409 PHASE_RESTARTED.
         * @param {number} sessionId
         * @param {string|number} phaseRef The snapshot phase's key.
         * @param {{ items: Array<Object>, restart?: boolean, reason?: string|null,
         *   applyToDesign?: boolean, expectedStartedAt?: string|null }} body
         */
        correctPhaseItems(sessionId, phaseRef, { items, restart = false, reason = null,
            applyToDesign = false, expectedStartedAt = null }) {
            const body = {
                items,
                restart:       restart === true,
                reason,
                applyToDesign: applyToDesign === true,
            };
            if (restart === true && typeof expectedStartedAt === "string") {
                body.expectedStartedAt = expectedStartedAt;
            }
            return send("put", `/activities/${sessionId}/phases/${phaseReference(phaseRef)}/items`,
                body);
        },

        /**
         * A correction of a phase's instructions
         * (PATCH /activities/:sid/phases/:phase/instructions). The content
         * type is not sent, so the server keeps the phase's.
         * @param {number} sessionId
         * @param {string|number} phaseRef The snapshot phase's key.
         * @param {{ instructions: string, applyToDesign?: boolean }} body
         */
        correctPhaseInstructions(sessionId, phaseRef, { instructions, applyToDesign = false }) {
            return send("patch",
                `/activities/${sessionId}/phases/${phaseReference(phaseRef)}/instructions`,
                { instructions, applyToDesign: applyToDesign === true });
        },

        /**
         * The corrections made to the activity: `{ items, restarts }`
         * (GET /activities/:sid/corrections).
         * @param {number} sessionId
         */
        readHistory(sessionId) {
            return send("get", `/activities/${sessionId}/corrections`);
        },
    };
}
