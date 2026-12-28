// Test data through the application's own HTTP API, so that each test starts
// from an activity it created and does not depend on what the stack already
// holds. The teacher's requests use the teacher's signed-in request context;
// each student's, that student's.
import { randomUUID } from "node:crypto";

async function json(response, label) {
    if (!response.ok()) {
        throw new Error(`${label} answered ${response.status()}: ${await response.text()}`);
    }
    return response.json();
}

// A five-point semantic differential whose answers need a justification
// of at least ten words, as in the canonical designs.
function semanticDifferential(text) {
    return {
        key:              randomUUID(),
        type:             "semantic-differential",
        definitionSchema: "semantic-differential/v1",
        definition:       {
            q_text:        text,
            l_pole:        "Left pole",
            r_pole:        "Right pole",
            points:        5,
            just_required: true,

            justification_minimum_length_required: true,
            min_just_length:                       10,
        },
    };
}

/**
 * The suite's design: an individual phase without chat, then a team phase
 * with chat that groups three participants. No case, no AI services and no
 * phase durations, so a launch needs nothing else from the stack.
 */
export function twoPhaseDesign(title) {
    return {
        schemaVersion: "ethicapp-design/v2",
        title,
        description:   "Created by the teacher browser suite (e2e/teacher).",
        phases:        [
            {
                key:                randomUUID(),
                mode:               "individual",
                chat:               false,
                anonymous:          false,
                stdntAmount:        3,
                grouping_algorithm: null,
                instructions:       "Answer on your own.",
                prevPhasesResponse: [],
                items:              [semanticDifferential("First phase question")],
            },
            {
                key:                randomUUID(),
                mode:               "team",
                chat:               true,
                anonymous:          false,
                stdntAmount:        3,
                grouping_algorithm: "random",
                instructions:       "Discuss with your group.",
                prevPhasesResponse: [],
                items:              [semanticDifferential("Second phase question")],
            },
        ],
    };
}

/** Saves `design` as a design of the teacher's; resolves with its id. */
export async function createDesign(teacher, design) {
    const body = await json(await teacher.post("/designs", { data: { design } }), "POST /designs");
    const id = body.id ?? body.result?.id ?? body.design?.id;
    if (!id) {
        throw new Error(`POST /designs answered without an id: ${JSON.stringify(body)}`);
    }
    return id;
}

/**
 * Launches an activity of `designId` the way the launch wizard does
 * (POST /sessions, then POST /activities), with its AI services off.
 * Resolves with `{ sessionId, code }`.
 */
export async function launchActivity(teacher, { designId, name, description }) {
    const session = await json(await teacher.post("/sessions", {
        data: { name, description, type: "T", additionalConfig: {} },
    }), "POST /sessions");
    const launched = await json(await teacher.post("/activities", {
        data: { sessionId: session.id, designId, aiServices: false },
    }), "POST /activities");
    return { sessionId: session.id, code: launched.activity.code };
}

/** A student joins the activity with its code, as the student app does. */
export async function joinActivity(student, code) {
    return json(await student.post("/student/api/sessions/join", {
        data: { code, device: "web" },
    }), "POST /student/api/sessions/join");
}

/** The teacher starts the activity's next phase (`expectedPhaseNumber`). */
export async function startNextPhase(teacher, sessionId, expectedPhaseNumber) {
    return json(await teacher.post(`/activities/${sessionId}/phases/next`, {
        data: { expectedPhaseNumber },
    }), "POST /activities/:id/phases/next");
}

/** The student's id, from the student app's session endpoint. */
export async function studentId(student) {
    const body = await json(await student.get("/student/api/session"), "GET /student/api/session");
    return body.uid;
}

/** The phase in progress as the student sees it (`current_phase_state`). */
export async function currentPhase(student, sessionId) {
    const body = await json(await student.get(`/activities/${sessionId}/current_phase_state`, {
        params: { invalidate: true },
    }), "GET /activities/:id/current_phase_state");
    return body.phase;
}

/** The student answers an item instance of the phase in progress. */
export async function submitResponse(student, sessionId, { itemInstanceId, value, justification }) {
    const responseBody = justification === undefined ? { value } : { value, justification };
    return json(await student.post(`/activities/${sessionId}/response`, {
        data: { itemInstanceId, body: responseBody },
    }), "POST /activities/:id/response");
}

/** The student's group in a phase, with its chat room. */
export async function studentGroup(student, phaseId, userId) {
    return json(await student.get(`/phases/${phaseId}/user_group/${userId}`),
        "GET /phases/:id/user_group/:user_id");
}

/** A participant writes in a chat room. */
export async function sendChatMessage(student, chatRoomId, content) {
    return json(await student.post(`/chat_rooms/${chatRoomId}/messages`, {
        data: { content },
    }), "POST /chat_rooms/:id/messages");
}

/** A chat room's messages, as a participant or the teacher reads them. */
export async function chatMessages(requester, chatRoomId) {
    return json(await requester.get(`/chat_rooms/${chatRoomId}/messages`),
        "GET /chat_rooms/:id/messages");
}

/** The teacher's descriptor of the activity (status, current phase). */
export async function activityDescriptor(teacher, sessionId) {
    return json(await teacher.get(`/activities/${sessionId}/descriptor`),
        "GET /activities/:id/descriptor");
}

/** The activity's participants, as the teacher lists them: `[{ id, name }]`. */
export async function participants(teacher, sessionId) {
    const body = await json(await teacher.get(`/sessions/${sessionId}/users`),
        "GET /sessions/:id/users");
    return body.users.filter(user => user.role === "A").map(({ id, name }) => ({ id, name }));
}
