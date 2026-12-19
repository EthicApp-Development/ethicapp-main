// Counts of the composing signal (epic #601, #1207) in this process, so an
// operator can tell from ethicapp's log whether the signal reaches the AI
// services. The counts hold numbers and service ids only: no draft text,
// user, group, session or room ids, names or room names.
//
// The socket handler (sockets/chat-composing.js), the forwarder
// (helpers/participant-activity-helper.js) and the Polyadic bridge
// (external-services/adapters/polyadic-bridge.adapter.js) count into the
// shared instance below. startComposingSignalReport() logs what was counted
// once per COMPOSING_REPORT_INTERVAL_MS at debug level, and nothing for a
// window without signals.

// What the socket handler and the forwarder count, in log order.
//
// - received: `chatComposing` events on an open socket, both roles;
// - rate_limited: dropped by the socket's rate limit;
// - invalid: dropped by the payload check;
// - refused: dropped by the access check, or because the writer has no label
//   in the group;
// - failed: the handling threw (logged on its own line);
// - notices: `onChatComposing` notices sent to a group, those sent on a
//   disconnect included;
// - coalesced: participants' signals the coalescing kept from the services;
// - no_services: signals that passed the coalescing in a phase with no
//   enabled AI service;
// - gated: signals whose phase enables services, but none subscribed to the
//   hook and allowed by the AI service policy;
// - forward_failed: the forwarding threw (logged on its own line).
export const COMPOSING_SIGNAL_COUNTERS = Object.freeze([
    "received",
    "rate_limited",
    "invalid",
    "refused",
    "failed",
    "notices",
    "coalesced",
    "no_services",
    "gated",
    "forward_failed",
]);

// What is counted per AI service, in log order.
//
// - delivered, rejected: the registry's outcome of each dispatch to the
//   service (dispatchEphemeralHook()); a rejected handler threw;
// - sent, not_running, invalid, failed: the Polyadic bridge's outcome of the
//   room-activity request (adapters/polyadic-bridge.activity.js);
// - skipped: the bridge knew no finished room for the group, so it sent
//   nothing.
export const COMPOSING_SERVICE_COUNTERS = Object.freeze([
    "delivered",
    "rejected",
    "sent",
    "not_running",
    "invalid",
    "failed",
    "skipped",
]);

export const COMPOSING_REPORT_INTERVAL_MS = 60000;

function zeroCounts(names) {
    return Object.fromEntries(names.map(name => [name, 0]));
}

function assertCounter(names, name) {
    if (!names.includes(name)) {
        throw new TypeError(`${name} is not a composing signal counter.`);
    }
}

/**
 * A set of composing signal counters.
 *
 * @returns {{
 *     count: (name: string, amount?: number) => void,
 *     countService: (serviceId: string, name: string, amount?: number) => void,
 *     snapshot: () => { services: Object<string, Object<string, number>> },
 *     drain: () => { services: Object<string, Object<string, number>> },
 * }} `snapshot()` returns every counter of COMPOSING_SIGNAL_COUNTERS and,
 *     under `services`, those of COMPOSING_SERVICE_COUNTERS for each service
 *     counted; `drain()` does the same and starts again from zero. A name
 *     outside those lists throws a TypeError.
 */
export function createComposingSignalCounters() {
    let counts = zeroCounts(COMPOSING_SIGNAL_COUNTERS);
    let services = new Map();

    function snapshot() {
        const byService = {};
        for (const [serviceId, serviceCounts] of services) {
            byService[serviceId] = { ...serviceCounts };
        }
        return { ...counts, services: byService };
    }

    return {
        count(name, amount = 1) {
            assertCounter(COMPOSING_SIGNAL_COUNTERS, name);
            counts[name] += amount;
        },
        countService(serviceId, name, amount = 1) {
            assertCounter(COMPOSING_SERVICE_COUNTERS, name);
            const key = String(serviceId);
            if (!services.has(key)) {
                services.set(key, zeroCounts(COMPOSING_SERVICE_COUNTERS));
            }
            services.get(key)[name] += amount;
        },
        snapshot,
        drain() {
            const current = snapshot();
            counts = zeroCounts(COMPOSING_SIGNAL_COUNTERS);
            services = new Map();
            return current;
        },
    };
}

// The process's counters.
export const composingSignalCounters = createComposingSignalCounters();

function formatCounts(names, counts) {
    return names.map(name => `${name}=${counts[name]}`).join(" ");
}

function isEmpty(snapshot) {
    return COMPOSING_SIGNAL_COUNTERS.every(name => snapshot[name] === 0)
        && Object.keys(snapshot.services).length === 0;
}

/**
 * The summary line of one window's counts, or null when nothing was counted:
 *
 * `[composing] Last 60 s: received=12 rate_limited=0 ... forward_failed=0 |
 * polyadic-devils-advocate: delivered=2 ... skipped=0`
 *
 * @param {ReturnType<ReturnType<typeof createComposingSignalCounters>["snapshot"]>} snapshot
 * @param {number} [intervalMs=COMPOSING_REPORT_INTERVAL_MS]
 * @returns {string|null}
 */
export function formatComposingSignalReport(snapshot, intervalMs = COMPOSING_REPORT_INTERVAL_MS) {
    if (isEmpty(snapshot)) {
        return null;
    }
    const parts = [formatCounts(COMPOSING_SIGNAL_COUNTERS, snapshot)];
    for (const [serviceId, counts] of Object.entries(snapshot.services)) {
        parts.push(`${serviceId}: ${formatCounts(COMPOSING_SERVICE_COUNTERS, counts)}`);
    }
    return `[composing] Last ${Math.round(intervalMs / 1000)} s: ${parts.join(" | ")}`;
}

/**
 * Logs the counts once per interval at debug level, from zero each time, and
 * nothing for a window without signals. The timer does not keep the process
 * alive.
 *
 * @param {Object} [options] - Replaced in tests.
 * @param {ReturnType<typeof createComposingSignalCounters>}
 *     [options.counters=composingSignalCounters]
 * @param {number} [options.intervalMs=COMPOSING_REPORT_INTERVAL_MS]
 * @param {{ debug: Function }} [options.logger=console]
 * @param {typeof setInterval} [options.setInterval]
 * @param {typeof clearInterval} [options.clearInterval]
 * @returns {{ report: () => void, stop: () => void }} `report()` logs and
 *     clears the current window at once.
 */
export function startComposingSignalReport({
    counters = composingSignalCounters,
    intervalMs = COMPOSING_REPORT_INTERVAL_MS,
    logger = console,
    setInterval: schedule = setInterval,
    clearInterval: cancel = clearInterval,
} = {}) {
    function report() {
        const line = formatComposingSignalReport(counters.drain(), intervalMs);
        if (line) {
            logger.debug(line);
        }
    }

    const timer = schedule(report, intervalMs);
    timer?.unref?.();

    return {
        report,
        stop: () => cancel(timer),
    };
}
