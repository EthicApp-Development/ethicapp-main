// The composing signal's counters and their periodic log line (#1207), with
// a fake timer and a fake logger.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    COMPOSING_REPORT_INTERVAL_MS,
    COMPOSING_SERVICE_COUNTERS,
    COMPOSING_SIGNAL_COUNTERS,
    createComposingSignalCounters,
    formatComposingSignalReport,
    startComposingSignalReport,
} from "../composing-signal-counters.js";

function createFakeTimer() {
    const timer = {
        callback:   null,
        intervalMs: null,
        unrefed:    false,
        cleared:    false,
        unref() {
            timer.unrefed = true;
        },
    };
    return {
        timer,
        setInterval: (callback, intervalMs) => {
            timer.callback = callback;
            timer.intervalMs = intervalMs;
            return timer;
        },
        clearInterval: (handle) => {
            assert.equal(handle, timer);
            timer.cleared = true;
        },
        tick: () => timer.callback(),
    };
}

describe("createComposingSignalCounters", () => {
    it("starts every signal counter at zero, with no service", () => {
        const counters = createComposingSignalCounters();
        const { services, ...signals } = counters.snapshot();
        assert.deepEqual(Object.keys(signals), COMPOSING_SIGNAL_COUNTERS);
        assert.ok(Object.values(signals).every(count => count === 0));
        assert.deepEqual(services, {});
    });

    it("counts signals and per-service outcomes", () => {
        const counters = createComposingSignalCounters();
        counters.count("received");
        counters.count("received", 2);
        counters.countService("polyadic-agent", "sent");
        counters.countService("polyadic-agent", "sent");
        counters.countService("polyadic-agent", "not_running");

        const snapshot = counters.snapshot();
        assert.equal(snapshot.received, 3);
        assert.deepEqual(Object.keys(snapshot.services["polyadic-agent"]), COMPOSING_SERVICE_COUNTERS);
        assert.equal(snapshot.services["polyadic-agent"].sent, 2);
        assert.equal(snapshot.services["polyadic-agent"].not_running, 1);
    });

    it("hands out copies, and drain() starts again from zero", () => {
        const counters = createComposingSignalCounters();
        counters.count("notices");
        counters.countService("a", "delivered");

        const snapshot = counters.snapshot();
        snapshot.notices = 99;
        snapshot.services.a.delivered = 99;
        assert.equal(counters.snapshot().notices, 1);
        assert.equal(counters.snapshot().services.a.delivered, 1);

        const drained = counters.drain();
        assert.equal(drained.notices, 1);
        assert.equal(drained.services.a.delivered, 1);
        assert.equal(counters.snapshot().notices, 0);
        assert.deepEqual(counters.snapshot().services, {});
    });

    it("refuses a name outside the lists", () => {
        const counters = createComposingSignalCounters();
        assert.throws(() => counters.count("sent"), TypeError);
        assert.throws(() => counters.count("userId"), TypeError);
        assert.throws(() => counters.countService("a", "received"), TypeError);
        assert.deepEqual(counters.snapshot().services, {});
    });
});

describe("formatComposingSignalReport", () => {
    it("is null for a window without counts", () => {
        assert.equal(formatComposingSignalReport(createComposingSignalCounters().snapshot()), null);
    });

    it("lists every counter in order, then each service's", () => {
        const counters = createComposingSignalCounters();
        counters.count("received", 12);
        counters.count("notices", 11);
        counters.count("refused");
        counters.count("coalesced", 8);
        counters.countService("polyadic-devils-advocate", "delivered", 3);
        counters.countService("polyadic-devils-advocate", "sent", 2);
        counters.countService("polyadic-devils-advocate", "skipped");

        assert.equal(
            formatComposingSignalReport(counters.snapshot()),
            "[composing] Last 60 s: received=12 rate_limited=0 invalid=0 refused=1 failed=0 notices=11 "
                + "coalesced=8 no_services=0 gated=0 forward_failed=0 | polyadic-devils-advocate: "
                + "delivered=3 rejected=0 sent=2 not_running=0 invalid=0 failed=0 skipped=1"
        );
    });

    it("names the window it reports", () => {
        const counters = createComposingSignalCounters();
        counters.count("received");
        assert.match(formatComposingSignalReport(counters.snapshot(), 30000), /^\[composing\] Last 30 s: /u);
    });
});

describe("startComposingSignalReport", () => {
    it("logs one debug line per window with counts, from zero each time", () => {
        const counters = createComposingSignalCounters();
        const fake = createFakeTimer();
        const lines = [];
        startComposingSignalReport({
            counters,
            logger:        { debug: line => lines.push(line) },
            setInterval:   fake.setInterval,
            clearInterval: fake.clearInterval,
        });

        assert.equal(fake.timer.intervalMs, COMPOSING_REPORT_INTERVAL_MS);
        assert.equal(fake.timer.unrefed, true, "the timer does not keep the process alive");

        counters.count("received", 2);
        fake.tick();
        fake.tick();
        counters.count("received");
        fake.tick();

        assert.equal(lines.length, 2, "nothing for the empty window");
        assert.match(lines[0], /received=2 /u);
        assert.match(lines[1], /received=1 /u);
    });

    it("reports at once on report(), and stops its timer", () => {
        const counters = createComposingSignalCounters();
        const fake = createFakeTimer();
        const lines = [];
        const reporter = startComposingSignalReport({
            counters,
            logger:        { debug: line => lines.push(line) },
            setInterval:   fake.setInterval,
            clearInterval: fake.clearInterval,
        });

        counters.countService("a", "failed");
        reporter.report();
        assert.equal(lines.length, 1);
        assert.match(lines[0], /\| a: .*failed=1/u);

        reporter.stop();
        assert.equal(fake.timer.cleared, true);
    });
});
