// The statistics of the responses to one semantic differential item (#1525,
// epic #1502), shared by the item type registry (backend/services/item-types/,
// for GET /phases/:id/stats) and the teacher dashboards. It has no imports and
// no I/O, so it runs unchanged in Node and in the teacher bundles built by
// esbuild and Vite.
//
// Each figure keeps the participants behind it, so a dashboard selection
// needs no second computation.

function onScale(value, points) {
    return Number.isInteger(value) && value >= 1 && value <= points;
}

// Whether a body has a justification, once trimmed, as the stored response
// keeps it.
function hasJustification(body) {
    return typeof body?.justification === "string" && body.justification.trim() !== "";
}

// The mean, the standard deviation (population) and the coefficient of
// variation (standard deviation over mean) of some values, unrounded; null
// without values.
function dispersion(values) {
    if (values.length === 0) {
        return { mean: null, standardDeviation: null, coefficientOfVariation: null };
    }
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0)
        / values.length;
    const standardDeviation = Math.sqrt(variance);
    return { mean, standardDeviation, coefficientOfVariation: standardDeviation / mean };
}

/**
 * The statistics of the responses to one semantic differential item.
 *
 * Pass each participant's latest response once. A body whose value is not an
 * integer from 1 to `points` is left out of every figure.
 *
 * Returns:
 *
 * - `count`: the responses counted;
 * - `completeCount`: those with a justification when the definition requires
 *   one (all of them otherwise), which GET /phases/:id/stats reports as each
 *   item's answered count;
 * - `distribution`: for each point from 1 to `points`, `{ value, count,
 *   participantIds }`, the participants who picked it in response order;
 * - `mean`, `standardDeviation` and `coefficientOfVariation` over the counted
 *   values, null without responses;
 * - `groups`: for each group given, in order, `{ groupId, participantIds,
 *   values, count, mean, standardDeviation, coefficientOfVariation }`, where
 *   `participantIds` are the group's members as given and `values` the
 *   counted values of those who answered, `{ participantId, value }` in
 *   member order. A group without counted values gets `count` 0 and null
 *   figures.
 *
 * @param {{ points: number, just_required?: boolean }} definition
 *   A `semantic-differential/v1` definition, or at least its scale and
 *   whether a justification is required.
 * @param {Array<{ participantId: unknown, body: object|null }>} responses
 * @param {Array<{ groupId: unknown, participantIds: Array<unknown> }>} [groups]
 *   The groups of a team phase; none outside one.
 */
export function semanticDifferentialStatistics(definition, responses, groups = []) {
    const points = definition?.points;
    const counted = (Array.isArray(responses) ? responses : [])
        .filter(response => onScale(response?.body?.value, points));

    const scale = Number.isInteger(points) && points > 0 ? points : 0;
    const distribution = Array.from({ length: scale },
        (_, index) => ({ value: index + 1, count: 0, participantIds: [] }));
    for (const { participantId, body } of counted) {
        const point = distribution[body.value - 1];
        point.count += 1;
        point.participantIds.push(participantId);
    }

    const completeCount = definition?.just_required
        ? counted.filter(({ body }) => hasJustification(body)).length
        : counted.length;

    const valueOf = new Map(counted.map(({ participantId, body }) => [participantId, body.value]));
    const groupStatistics = (Array.isArray(groups) ? groups : []).map(group => {
        const participantIds = Array.isArray(group?.participantIds)
            ? [...group.participantIds]
            : [];
        const values = participantIds
            .filter(participantId => valueOf.has(participantId))
            .map(participantId => ({ participantId, value: valueOf.get(participantId) }));
        return {
            groupId: group?.groupId ?? null,
            participantIds,
            values,
            count:   values.length,
            ...dispersion(values.map(({ value }) => value)),
        };
    });

    return {
        count:  counted.length,
        completeCount,
        distribution,
        ...dispersion(counted.map(({ body }) => body.value)),
        groups: groupStatistics,
    };
}
