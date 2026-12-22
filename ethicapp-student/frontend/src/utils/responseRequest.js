/**
 * The request of POST /activities/:id/response (#1372, #1377):
 * `{ itemInstanceId, body }`, where `body` follows the item type's response
 * schema (for a semantic differential, semantic-differential-response/v1),
 * and `phaseId`, the phase the participant answered in, which the server's
 * response policy reads for the grace window after an automatic advance.
 * Pure.
 *
 * @param {{ itemInstanceId: unknown, body: unknown, phaseId?: unknown }} payload
 * @returns {{ itemInstanceId: number, body: object, phaseId?: number }|null}
 *     null without a positive item instance id or an object body.
 */
export function responseRequest(payload) {
  const itemInstanceId = Number(payload?.itemInstanceId);
  const body = payload?.body;
  if (!Number.isSafeInteger(itemInstanceId) || itemInstanceId <= 0
    || !body || typeof body !== 'object' || Array.isArray(body)) {
    return null;
  }

  const request = { itemInstanceId, body };
  const phaseId = Number(payload.phaseId);
  if (Number.isSafeInteger(phaseId) && phaseId > 0) {
    request.phaseId = phaseId;
  }
  return request;
}
