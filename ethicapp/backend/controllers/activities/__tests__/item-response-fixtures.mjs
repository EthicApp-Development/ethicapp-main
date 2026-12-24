// Fixtures of the integration suites of responses (#1372, epic #1364): a
// launched activity with its design snapshot, phases inserted as phase start
// leaves them (started_at, start_trigger, the session's current_stage), one
// semantic differential item instance per phase and groups. They insert rows
// directly, so the suites do not depend on phase start (#1371). This file is
// a test helper, not a test: its name does not end in .integration-test.mjs.
import { randomUUID } from "node:crypto";

export const SD_DEFINITION = Object.freeze({
    q_text:                                "Is it fair?",
    l_pole:                                "No",
    r_pole:                                "Yes",
    points:                                7,
    just_required:                         false,
    justification_minimum_length_required: false,
    min_just_length:                       0,
});

/**
 * An `ethicapp-design/v2` document of `phases.length` phases, each phase
 * `{ mode, prevPhasesResponse: [numbers] }`; the numbers become keys.
 */
export function designSnapshot(phases) {
    const keys = phases.map(() => randomUUID());
    return {
        schemaVersion: "ethicapp-design/v2",
        title:         "Integration design",
        phases:        phases.map((phase, index) => ({
            key:                keys[index],
            mode:               phase.mode ?? "individual",
            chat:               false,
            anonymous:          phase.anonymous ?? false,
            stdntAmount:        2,
            grouping_algorithm: phase.mode === "team" ? "random" : null,
            instructions:       `Phase ${index + 1}`,
            prevPhasesResponse: (phase.prevPhasesResponse ?? []).map(number => keys[number - 1]),
            items:              [{
                key:              randomUUID(),
                type:             "semantic-differential",
                definitionSchema: "semantic-differential/v1",
                definition:       SD_DEFINITION,
            }],
        })),
    };
}

export function createFixtures(query) {
    async function createUser(role) {
        const [user] = await query(`
            INSERT INTO users (name, mail, role)
            VALUES ('Integration user', $1, $2)
            RETURNING id;
        `, [`${randomUUID()}@integration.test`, role]);
        return { uid: Number(user.id), role };
    }

    // A launched hard-mode activity with `students` enrolled and no phase yet.
    async function createActivity(teacher, students, phases = [{}, {}, {}]) {
        const snapshot = designSnapshot(phases);
        const [{ id: sessionId }] = await query(`
            INSERT INTO sessions (name, descr, creator, time, status, type, time_mode,
                                  ai_services_enabled)
            VALUES ('Integration session', '', $1, now(), 2, 'T', 'hard', false)
            RETURNING id;
        `, [teacher.uid]);
        const [{ id: designId }] = await query(
            "INSERT INTO designs (creator, design) VALUES ($1, $2) RETURNING id;",
            [teacher.uid, snapshot]
        );
        // The design's content revision, as a launch copies it (V60, #1434).
        await query(`
            INSERT INTO activity (design, session, design_snapshot, design_schema_version,
                                  design_revision)
            SELECT $1::integer, $2::integer, $3::jsonb, 'ethicapp-design/v2', content_revision
            FROM designs
            WHERE id = $1;
        `, [designId, sessionId, snapshot]);
        for (const student of students) {
            await query("INSERT INTO sesusers (sesid, uid) VALUES ($1, $2);", [sessionId, student.uid]);
        }
        return { sessionId: Number(sessionId), teacherId: teacher.uid, snapshot, phases: [] };
    }

    // An item instance of the phase, from the snapshot's item at `index`.
    async function addItemInstance(activity, phaseId, number, { position = 0, revision = 1 } = {}) {
        const item = activity.snapshot.phases[number - 1].items[0];
        const [row] = await query(`
            INSERT INTO item_instances (session_id, phase_id, item_key, position, item_type,
                                        definition_schema, definition, revision)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            RETURNING id;
        `, [activity.sessionId, phaseId, position === 0 ? item.key : randomUUID(), position,
            item.type, item.definitionSchema, item.definition, revision]);
        return Number(row.id);
    }

    async function createGroup(sessionId, phaseId, members) {
        const [group] = await query(`
            INSERT INTO teams (sesid, leader, stageid)
            VALUES ($1, $2, $3)
            RETURNING id;
        `, [sessionId, members[0].uid, phaseId]);
        for (const [index, member] of members.entries()) {
            await query(
                "INSERT INTO teamusers (tmid, uid, anon_mask) VALUES ($1, $2, $3);",
                [group.id, member.uid, String.fromCharCode(65 + index)]
            );
        }
        return Number(group.id);
    }

    /**
     * Starts the activity's next phase as phase start leaves it: a `stages`
     * row started now by `trigger`, the session's current phase, its item
     * instance and, for a team phase, one group of `groupMembers`.
     */
    async function startPhase(activity, trigger = "teacher", { groupMembers = null } = {}) {
        const number = activity.phases.length + 1;
        const designPhase = activity.snapshot.phases[number - 1];
        const [{ id }] = await query(`
            INSERT INTO stages (number, type, anon, chat, sesid, prev_ans, started_at,
                                start_trigger, duration_seconds, ends_at)
            VALUES ($1, $2, false, false, $3, $4, now(), $5, 300, now() + interval '5 minutes')
            RETURNING id;
        `, [number, designPhase.mode, activity.sessionId,
            JSON.stringify(activity.phases.length ? [number - 1] : []), trigger]);
        const phaseId = Number(id);
        await query("UPDATE sessions SET current_stage = $1 WHERE id = $2;",
            [phaseId, activity.sessionId]);
        const itemInstanceId = await addItemInstance(activity, phaseId, number);
        const groupId = groupMembers
            ? await createGroup(activity.sessionId, phaseId, groupMembers)
            : null;
        const phase = { id: phaseId, number, itemInstanceId, groupId };
        activity.phases.push(phase);
        return phase;
    }

    // Moves the start of phase `phaseId` `seconds` into the past.
    async function startedSecondsAgo(phaseId, seconds) {
        await query(`
            UPDATE stages
            SET started_at = now() - $2::integer * interval '1 second'
            WHERE id = $1;
        `, [phaseId, seconds]);
    }

    // A participant's responses to an item instance, in iteration order.
    async function storedResponses(userId, itemInstanceId) {
        const rows = await query(`
            SELECT body, iteration, item_revision, group_id, response_schema
            FROM responses
            WHERE user_id = $1
              AND item_instance_id = $2
            ORDER BY iteration;
        `, [userId, itemInstanceId]);
        return rows.map(row => ({
            ...row,
            group_id: row.group_id === null ? null : Number(row.group_id),
        }));
    }

    return {
        createUser,
        createActivity,
        addItemInstance,
        createGroup,
        startPhase,
        startedSecondsAgo,
        storedResponses,
    };
}
