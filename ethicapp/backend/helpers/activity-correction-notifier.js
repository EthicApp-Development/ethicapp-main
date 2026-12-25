/**
 * The real-time event of a correction of a running activity (epic #1414,
 * #1418): `onItemsCorrected`, sent to the students' (/student) and the
 * teacher's (/teacher) Socket.IO namespaces, in the room `session-<sessionId>`
 * of each, after the correction commits. sockets/student.socket.js and
 * sockets/teacher.socket.js document the payload:
 *
 *   { sessionId, phaseId, phaseNumber,
 *     items: [{ itemInstanceId, revision }], instructionsCorrected }
 *
 * Nothing here throws: an emit that fails is logged, since the correction is
 * already committed and must stand. Socket.IO has no Redis adapter, so an
 * emit reaches the clients of this process only, as the phase clock's events
 * (helpers/phase-clock-notifier.js).
 */
import { studentNotifications, teacherNotifications } from "../config/socket.config.js";

/**
 * @param {Object} [dependencies]
 * @param {() => Object|null} [dependencies.students] The /student
 *        notifications (toStudentsNotifications), null before Socket.IO is
 *        initialized.
 * @param {() => Object|null} [dependencies.teachers] The /teacher
 *        notifications (toTeacherNotifications), likewise.
 * @param {{ error: Function }} [dependencies.logger]
 */
export function createActivityCorrectionNotifier({
    students = () => studentNotifications,
    teachers = () => teacherNotifications,
    logger = console,
} = {}) {
    const audiences = { students, teachers };

    function emit(audience, sessionId, payload) {
        try {
            const notifications = audiences[audience]();
            if (!notifications) {
                throw new Error("Socket.IO is not initialized in this process.");
            }
            notifications.itemsCorrected(sessionId, payload);
        } catch (error) {
            logger.error("[activity-corrections] Could not send onItemsCorrected to the "
                + `${audience} of session ${sessionId}.`, error);
        }
    }

    /**
     * After a correction committed.
     * @param {number} sessionId
     * @param {{ phaseId: number|null, phaseNumber: number,
     *           items: Array<{ itemInstanceId: number, revision: number }>,
     *           instructionsCorrected: boolean }} correction
     */
    function itemsCorrected(sessionId, { phaseId, phaseNumber, items, instructionsCorrected }) {
        const id = Number(sessionId);
        const payload = {
            sessionId: id,
            phaseId:   phaseId ?? null,
            phaseNumber,
            items:     items.map(({ itemInstanceId, revision }) => ({
                itemInstanceId,
                revision,
            })),
            instructionsCorrected: instructionsCorrected === true,
        };
        emit("students", id, payload);
        emit("teachers", id, payload);
    }

    return { itemsCorrected };
}

const defaultActivityCorrectionNotifier = createActivityCorrectionNotifier();

export default defaultActivityCorrectionNotifier;
