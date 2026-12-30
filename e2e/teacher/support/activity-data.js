// Activities in a given state, made through the application's own API for
// the activities, launch, reports and home tests. Each one has a title and a
// description unique to the run, the project and the test, so a test finds
// its own rows whatever else the seeded teacher has.
import * as api from "./activity-api.js";

/** A text unique to this run, project and test: "E2E <label> es_CL m3k9x2". */
export function uniqueTitle(testInfo, label) {
    return `E2E ${label} ${testInfo.project.name} ${Date.now().toString(36)}`;
}

// The states an activity is made in, in the order it goes through them.
export const ACTIVITY_STATES = Object.freeze([
    "not-started", "in-progress", "finished", "archived",
]);

/**
 * Launches an activity named `name`, with `description`, of design
 * `designId` or of a new suite design (`twoPhaseDesign`) titled `name`, then
 * takes it to `state`: "not-started" (launched only), "in-progress" (its
 * first phase started), "finished" or "archived". Resolves with
 * `{ sessionId, code, designId, name, description, titleText }`, where
 * `titleText` is "name · description", as the activity lists show it.
 */
export async function makeActivity(teacherApi, {
    name, description, designId = null, state = "not-started",
}) {
    if (!ACTIVITY_STATES.includes(state)) {
        throw new Error(`Unknown activity state "${state}".`);
    }
    const design = designId ?? await api.createDesign(teacherApi, api.twoPhaseDesign(name));
    const { sessionId, code } = await api.launchActivity(teacherApi, {
        designId: design, name, description,
    });
    const reached = ACTIVITY_STATES.indexOf(state);
    if (reached >= ACTIVITY_STATES.indexOf("in-progress")) {
        await api.startNextPhase(teacherApi, sessionId, 0);
    }
    if (reached >= ACTIVITY_STATES.indexOf("finished")) {
        await api.finishActivity(teacherApi, sessionId);
    }
    if (state === "archived") {
        await api.setActivityArchived(teacherApi, sessionId, true);
    }
    return {
        sessionId, code, designId:  design, name, description,
        titleText: `${name} · ${description}`,
    };
}
