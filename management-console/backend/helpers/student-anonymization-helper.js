import {
    eraseExternalServicePayloads,
    recordUserErasureRequests,
} from "./student-ai-service-data-helper.js";
import { redactActivityTexts } from "./activity-text-redaction.js";
import { redactMediationDecisionReasons } from "./mediation-decision-erasure.js";
import { handleAccountTakeouts } from "./takeout-package-helper.js";
import {
    profileImageDeletionEntries,
    recordUploadDeletionRequests,
} from "./upload-deletion-helper.js";

// The per-account anonymization step and the runs that record it. The
// scheduled job anonymizes students with it; the management console uses
// the same step when an administrator forgets a student (#876) or a teacher
// (#877). The file keeps its historical name, which the job and the runbook
// use.

const DEFAULT_PLACEHOLDER_TEXT = "******";
const STUDENT_ROLE = "A";
const TEACHER_ROLE = "P";

// The anonymous identity of each role the step accepts.
const ANONYMOUS_IDENTITY_LABELS = Object.freeze({
    [STUDENT_ROLE]: { firstname: "Anonymous", lastname: "Student", emailPrefix: "anon-student" },
    [TEACHER_ROLE]: { firstname: "Former", lastname: "Teacher", emailPrefix: "anon-teacher" },
});

// The event message of an account the step skips, by role.
const SKIPPED_MESSAGES = Object.freeze({
    [STUDENT_ROLE]: "Account was already anonymized or is no longer a student.",
    [TEACHER_ROLE]: "Account was already anonymized or is no longer a teacher.",
});

// The event message of a test account the scheduled job skips (V53, #1335).
const SKIPPED_TEST_ACCOUNT_MESSAGE = "Account is marked as a test account.";

// The reason the step returns for an account skipped as a test account.
const SKIPPED_TEST_ACCOUNT_REASON = "test_account";

function parseBoolean(value) {
    return String(value || "").trim().toLowerCase() === "true";
}

function parseKeyValueArgs(argv = []) {
    return argv.reduce((acc, arg) => {
        if (!arg.startsWith("--")) {
            return acc;
        }

        const [key, ...valueParts] = arg.slice(2).split("=");
        acc[key] = valueParts.length > 0 ? valueParts.join("=") : true;
        return acc;
    }, {});
}

function parseStudentAnonymizationOptions(argv = [], env = process.env) {
    const args = parseKeyValueArgs(argv);

    return {
        dryRun: args["dry-run"] === true || parseBoolean(env.STUDENT_ANONYMIZATION_DRY_RUN),
        placeholderText: String(
            args.placeholder ||
            env.STUDENT_ANONYMIZATION_PLACEHOLDER_TEXT ||
            DEFAULT_PLACEHOLDER_TEXT
        ),
        triggeredBy: String(args["triggered-by"] || env.STUDENT_ANONYMIZATION_TRIGGERED_BY || "").trim() || null,
        processName: String(args["process-name"] || env.STUDENT_ANONYMIZATION_PROCESS_NAME || "student-anonymization-job").trim(),
    };
}

function anonymousIdentityLabels(role) {
    const labels = ANONYMOUS_IDENTITY_LABELS[role];

    if (!labels) {
        throw new Error(`Accounts with role ${role} cannot be anonymized.`);
    }

    return labels;
}

// The values that replace an account's identity: "Anonymous Student 42" for
// a student, "Former Teacher 42" for a teacher. The email is in the reserved
// .invalid domain, so it reaches no one and never collides with a real
// account.
function buildAnonymousIdentity(role, userId) {
    const normalizedUserId = Number(userId);
    const labels = anonymousIdentityLabels(role);

    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) {
        throw new Error("A positive integer user id is required to build an anonymous identity.");
    }

    return {
        name: `${labels.firstname} ${labels.lastname} ${normalizedUserId}`,
        firstname: labels.firstname,
        lastname: `${labels.lastname} ${normalizedUserId}`,
        email: `${labels.emailPrefix}-${normalizedUserId}@anonymous.invalid`,
    };
}

function buildAnonymousStudentIdentity(userId) {
    return buildAnonymousIdentity(STUDENT_ROLE, userId);
}

function buildAnonymousTeacherIdentity(userId) {
    return buildAnonymousIdentity(TEACHER_ROLE, userId);
}

function createDefaultLogger(logger = console) {
    return {
        info: logger.info ? logger.info.bind(logger) : console.log,
        error: logger.error ? logger.error.bind(logger) : console.error,
    };
}

async function withClient(pool, callback) {
    const client = await pool.connect();

    try {
        return await callback(client);
    } finally {
        client.release();
    }
}

// The students the scheduled job anonymizes, and how many students it
// leaves out because an administrator marked them as test accounts (V53,
// #1335). Resolves to { candidates, skippedTestAccounts }.
async function selectCandidateStudents(client) {
    const result = await client.query(
        `
            SELECT id, mail
            FROM users
            WHERE role = $1
              AND anonymized_at IS NULL
              AND is_test_account = false
            ORDER BY id
        `,
        [STUDENT_ROLE]
    );

    const testAccountsResult = await client.query(
        `
            SELECT count(*)::int AS skipped_test_accounts
            FROM users
            WHERE role = $1
              AND anonymized_at IS NULL
              AND is_test_account = true
        `,
        [STUDENT_ROLE]
    );

    return {
        candidates:          result.rows,
        skippedTestAccounts: Number(testAccountsResult.rows[0]?.skipped_test_accounts) || 0,
    };
}

// `options.targetRole` is the role of the accounts the run anonymizes: `A`,
// the default and always for the scheduled job, or `P` (V32).
async function createAnonymizationRun(client, options, totalAccounts) {
    const targetRole = options.targetRole || STUDENT_ROLE;
    anonymousIdentityLabels(targetRole);

    const result = await client.query(
        `
            INSERT INTO student_anonymization_runs
                (status, dry_run, placeholder_text, target_role, total_accounts, triggered_by, process_name)
            VALUES
                ('running', $1, $2, $3, $4, $5, $6)
            RETURNING id
        `,
        [
            options.dryRun,
            options.placeholderText,
            targetRole,
            totalAccounts,
            options.triggeredBy,
            options.processName,
        ]
    );

    return Number(result.rows[0].id);
}

function resolveRunStatus({ total, failed }) {
    if (failed > 0 && failed >= total) {
        return "failed";
    }

    if (failed > 0) {
        return "completed_with_failures";
    }

    return "completed";
}

// `counters.skippedTestAccounts`, set by the scheduled job only, is the
// number of test accounts the run left out (V53); a run without it records 0.
async function finalizeAnonymizationRun(client, runId, counters) {
    const status = resolveRunStatus(counters);

    await client.query(
        `
            UPDATE student_anonymization_runs
            SET status = $1,
                succeeded_accounts = $2,
                failed_accounts = $3,
                skipped_test_accounts = $4,
                finished_at = NOW()
            WHERE id = $5
        `,
        [status, counters.succeeded, counters.failed, counters.skippedTestAccounts || 0, runId]
    );
}

async function recordDryRunEvent(pool, runId, user) {
    await withClient(pool, async (client) => {
        await client.query(
            `
                INSERT INTO student_anonymization_events
                    (run_id, user_id, status, message, finished_at)
                VALUES
                    ($1, $2, 'skipped', 'Dry run: account would be anonymized.', NOW())
            `,
            [runId, user.id]
        );
    });

    return { status: "skipped" };
}

async function recordFailedEvent(pool, runId, userId, error) {
    await withClient(pool, async (client) => {
        await client.query(
            `
                INSERT INTO student_anonymization_events
                    (run_id, user_id, status, message, error_code, error_detail, finished_at)
                VALUES
                    ($1, $2, 'failed', 'Account anonymization failed.', $3, $4, NOW())
                ON CONFLICT (run_id, user_id) DO UPDATE
                SET status = EXCLUDED.status,
                    message = EXCLUDED.message,
                    error_code = EXCLUDED.error_code,
                    error_detail = EXCLUDED.error_detail,
                    finished_at = EXCLUDED.finished_at
            `,
            [runId, userId, error.code || error.name || "ANONYMIZATION_FAILED", error.message || String(error)]
        );
    });
}

// The per-account step, inside the caller's transaction on `client`: the
// event row, the lock on the account, and every change. The scheduled job
// runs it in a transaction of its own per account (anonymizeStudentAccount);
// the management console runs it in the transaction that also writes the
// run and the administrator's audit row (account-forgetting.service.js).
//
// `options.targetRole` is the role the account must still have: `A` (the
// default) or `P`. The step is the same for both roles. It replaces the
// account's identity with buildAnonymousIdentity(role), disables it, ends
// its sessions (session_version), deletes its credentials (password, reset
// tokens, passkeys), replaces the text it wrote with the placeholder, erases
// the strings of its AI service payloads, deletes its takeout requests and
// invalidates the other teachers' takeout packages that may hold it (#1304),
// and records the AI Additions erasure requests and the deletion of its
// profile images and of those packages' files, which ethicapp processes in
// the background. A teacher's materials are handled by the caller, before
// the step (teacher-materials-helper.js).
//
// `options.takeoutOwnerIds`, when given, names the teachers whose takeout
// packages may hold the account; forgetting a teacher finds them before it
// transfers the teacher's activities. Otherwise the step reads them: the
// teachers of the activities the account took part in.
//
// `options.skipTestAccounts`, set by the scheduled job only, skips an
// account an administrator marked as a test account (V53, #1335), also one
// marked after the job selected its candidates. Forgetting an account from
// the console leaves it unset: it is an explicit request.
//
// Resolves to { status: 'skipped' } when the account no longer has the role
// or is already anonymized, { status: 'skipped', reason: 'test_account' }
// when it is a test account the job skips, or { status: 'succeeded', counts,
// erasureServiceIds }.
async function anonymizeAccountInTransaction(client, runId, user, options) {
    const targetRole = options.targetRole || STUDENT_ROLE;
    const identity = buildAnonymousIdentity(targetRole, user.id);
    const skipTestAccounts = options.skipTestAccounts === true;

    await client.query(
        `
            INSERT INTO student_anonymization_events
                (run_id, user_id, status, message)
            VALUES
                ($1, $2, 'started', 'Account anonymization started.')
        `,
        [runId, user.id]
    );

    const currentUserResult = await client.query(
        `
            SELECT id, mail, profile_image_path, profile_image_topbar_path, is_test_account
            FROM users
            WHERE id = $1
              AND role = $2
              AND anonymized_at IS NULL
            FOR UPDATE
        `,
        [user.id, targetRole]
    );

    if (skipTestAccounts && currentUserResult.rows[0]?.is_test_account === true) {
        await client.query(
            `
                UPDATE student_anonymization_events
                SET status = 'skipped',
                    message = $3,
                    finished_at = NOW()
                WHERE run_id = $1
                  AND user_id = $2
            `,
            [runId, user.id, SKIPPED_TEST_ACCOUNT_MESSAGE]
        );
        return { status: "skipped", reason: SKIPPED_TEST_ACCOUNT_REASON };
    }

    if (currentUserResult.rowCount === 0) {
        await client.query(
            `
                UPDATE student_anonymization_events
                SET status = 'skipped',
                    message = $3,
                    finished_at = NOW()
                WHERE run_id = $1
                  AND user_id = $2
            `,
            [runId, user.id, SKIPPED_MESSAGES[targetRole]]
        );
        return { status: "skipped" };
    }

    const currentUser = currentUserResult.rows[0];

    // Before the account's messages and names are replaced: they are what
    // the reasons of the AI services' mediation decisions are redacted of
    // (#1222).
    const mediationDecisions = await redactMediationDecisionReasons(
        client,
        user.id,
        options.placeholderText
    );

    const differentialSelectionResult = await client.query(
        `
            UPDATE differential_selection
            SET comment = $1
            WHERE uid = $2
              AND comment IS NOT NULL
        `,
        [options.placeholderText, user.id]
    );

    const differentialChatResult = await client.query(
        `
            UPDATE differential_chat
            SET content = $1
            WHERE uid = $2
              AND content IS NOT NULL
        `,
        [options.placeholderText, user.id]
    );

    const rankingChatResult = await client.query(
        `
            UPDATE chat
            SET content = $1
            WHERE uid = $2
              AND content IS NOT NULL
        `,
        [options.placeholderText, user.id]
    );

    const actorSelectionResult = await client.query(
        `
            UPDATE actor_selection
            SET description = $1
            WHERE uid = $2
              AND description IS NOT NULL
        `,
        [options.placeholderText, user.id]
    );

    // The same text in the generic model (V56, #1370): the free text of the
    // account's responses and its chat messages. Both models are handled
    // until #1380 drops the legacy tables above.
    const activityTexts = await redactActivityTexts(client, user.id, options.placeholderText);

    const externalPayloads = await eraseExternalServicePayloads(client, user.id, options.placeholderText);

    const sessionDeviceResult = await client.query(
        `
            UPDATE sesusers
            SET device = NULL
            WHERE uid = $1
              AND device IS NOT NULL
        `,
        [user.id]
    );

    const passwordResetResult = await client.query(
        `
            DELETE FROM pass_reset
            WHERE lower(mail) = lower($1)
        `,
        [currentUser.mail]
    );

    const passkeyResult = await client.query(
        `
            DELETE FROM user_passkeys
            WHERE user_id = $1
        `,
        [user.id]
    );

    await client.query(
        `
            UPDATE users
            SET name = $1,
                firstname = $2,
                lastname = $3,
                mail = $4,
                sex = NULL,
                pass = '',
                password_bcrypt = NULL,
                last_login_at = NULL,
                active = false,
                email_confirmed = false,
                profile_image_path = NULL,
                profile_image_topbar_path = NULL,
                session_version = session_version + 1,
                anonymized_at = NOW(),
                anonymization_run_id = $5
            WHERE id = $6
        `,
        [
            identity.name,
            identity.firstname,
            identity.lastname,
            identity.email,
            runId,
            user.id,
        ]
    );

    // Takeout packages (#1304): the account's own requests are deleted, and
    // the requests of the teachers whose packages may hold the account are
    // marked expired (takeout-package-helper.js).
    const takeouts = await handleAccountTakeouts(client, user.id, {
        ownerIds: options.takeoutOwnerIds ?? null,
    });

    // The files of the profile images whose paths were just cleared, and of
    // the takeout packages above. ethicapp deletes them in the background
    // (V32).
    const profileImageEntries = profileImageDeletionEntries(
        currentUser.profile_image_path,
        currentUser.profile_image_topbar_path
    );
    await recordUploadDeletionRequests(
        client,
        user.id,
        runId,
        [...profileImageEntries, ...takeouts.fileEntries]
    );
    const profileImageFiles = new Set(profileImageEntries.map(entry => entry.path)).size;
    const takeoutFiles = new Set(takeouts.fileEntries.map(entry => entry.path)).size;

    // AI Additions is asked to forget the account after the commit, by
    // ethicapp, in the background.
    const erasureServiceIds = await recordUserErasureRequests(client, user.id, runId);

    const counts = {
        differentialSelectionComments: differentialSelectionResult.rowCount || 0,
        differentialChatMessages: differentialChatResult.rowCount || 0,
        chatMessages: rankingChatResult.rowCount || 0,
        actorSelectionDescriptions: actorSelectionResult.rowCount || 0,
        responseBodies: activityTexts.responseBodies,
        chatMessageContents: activityTexts.chatMessageContents,
        externalServiceResults: externalPayloads.results,
        externalServiceJobs: externalPayloads.jobs,
        mediationDecisionReasons: mediationDecisions.decisions,
        mediationDecisionPayloads: mediationDecisions.results,
        sessionDevices: sessionDeviceResult.rowCount || 0,
        passwordResetTokens: passwordResetResult.rowCount || 0,
        passkeys: passkeyResult.rowCount || 0,
        profileImageFiles,
        takeoutRequestsDeleted: takeouts.deletedRequests,
        takeoutRequestsInvalidated: takeouts.invalidatedRequests,
        takeoutFiles,
    };

    const message = [
        "Account anonymized.",
        `differential_selection comments updated: ${counts.differentialSelectionComments}.`,
        `differential_chat messages updated: ${counts.differentialChatMessages}.`,
        `chat messages updated: ${counts.chatMessages}.`,
        `actor_selection descriptions updated: ${counts.actorSelectionDescriptions}.`,
        `responses bodies redacted: ${counts.responseBodies}.`,
        `chat_messages contents updated: ${counts.chatMessageContents}.`,
        `external_service_results payloads erased: ${counts.externalServiceResults}.`,
        `external_service_jobs payloads erased: ${counts.externalServiceJobs}.`,
        `mediation decision reasons redacted: ${counts.mediationDecisionReasons}.`,
        `mediation decision payloads redacted: ${counts.mediationDecisionPayloads}.`,
        `session device values cleared: ${counts.sessionDevices}.`,
        `password reset tokens deleted: ${counts.passwordResetTokens}.`,
        `passkeys deleted: ${counts.passkeys}.`,
        `profile image deletions recorded: ${counts.profileImageFiles}.`,
        `takeout requests deleted: ${counts.takeoutRequestsDeleted}.`,
        `other teachers' takeout requests invalidated: ${counts.takeoutRequestsInvalidated}.`,
        `takeout file deletions recorded: ${counts.takeoutFiles}.`,
        `AI service erasure requests recorded: ${erasureServiceIds.join(", ")}.`,
    ].join(" ");

    await client.query(
        `
            UPDATE student_anonymization_events
            SET status = 'succeeded',
                message = $1,
                finished_at = NOW()
            WHERE run_id = $2
              AND user_id = $3
        `,
        [message, runId, user.id]
    );

    return { status: "succeeded", counts, erasureServiceIds };
}

// The step for a student, as the scheduled job and #876 call it.
async function anonymizeStudentAccountInTransaction(client, runId, user, options) {
    return anonymizeAccountInTransaction(client, runId, user, { ...options, targetRole: STUDENT_ROLE });
}

async function anonymizeStudentAccount(pool, runId, user, options) {
    return withClient(pool, async (client) => {
        await client.query("BEGIN");

        try {
            const result = await anonymizeStudentAccountInTransaction(client, runId, user, options);
            await client.query("COMMIT");
            return result;
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        }
    });
}

async function runStudentAnonymization({ pool, options, logger = console }) {
    const normalizedLogger = createDefaultLogger(logger);
    const runOptions = {
        dryRun: Boolean(options?.dryRun),
        placeholderText: String(options?.placeholderText || DEFAULT_PLACEHOLDER_TEXT),
        triggeredBy: options?.triggeredBy || null,
        processName: options?.processName || "student-anonymization-job",
    };

    // The scheduled job's step skips test accounts; a forgetting does not.
    const stepOptions = { ...runOptions, skipTestAccounts: true };
    const { candidates, skippedTestAccounts } = await withClient(pool, selectCandidateStudents);
    const runId = await withClient(pool, client => createAnonymizationRun(client, runOptions, candidates.length));
    // skippedTestAccounts counts the test accounts left out of the
    // candidates, plus any marked after the selection, which the step skips.
    const counters = {
        total: candidates.length,
        succeeded: 0,
        skipped: 0,
        failed: 0,
        skippedTestAccounts,
    };

    normalizedLogger.info(
        `[student-anonymization] run ${runId} started; candidates=${candidates.length}; `
        + `skippedTestAccounts=${skippedTestAccounts}; dryRun=${runOptions.dryRun}`
    );

    for (const [index, user] of candidates.entries()) {
        normalizedLogger.info(
            `[student-anonymization] anonymizing account ${index + 1} of ${candidates.length}: user ${user.id}`
        );

        try {
            const result = runOptions.dryRun
                ? await recordDryRunEvent(pool, runId, user)
                : await anonymizeStudentAccount(pool, runId, user, stepOptions);

            if (result.status === "succeeded") {
                counters.succeeded += 1;
                normalizedLogger.info(`[student-anonymization] user ${user.id} anonymized successfully`);
            } else {
                counters.skipped += 1;
                if (result.reason === SKIPPED_TEST_ACCOUNT_REASON) {
                    counters.skippedTestAccounts += 1;
                }
                normalizedLogger.info(`[student-anonymization] user ${user.id} skipped: ${result.status}`);
            }
        } catch (error) {
            counters.failed += 1;
            normalizedLogger.error(
                `[student-anonymization] user ${user.id} failed: ${error.message || error}`
            );
            await recordFailedEvent(pool, runId, user.id, error);
        }
    }

    await withClient(pool, client => finalizeAnonymizationRun(client, runId, counters));

    normalizedLogger.info(
        `[student-anonymization] run ${runId} finished; total=${counters.total}; succeeded=${counters.succeeded}; skipped=${counters.skipped}; failed=${counters.failed}; skippedTestAccounts=${counters.skippedTestAccounts}`
    );

    return {
        runId,
        ...counters,
        dryRun: runOptions.dryRun,
        status: resolveRunStatus(counters),
    };
}

export {
    DEFAULT_PLACEHOLDER_TEXT,
    STUDENT_ROLE,
    TEACHER_ROLE,
    anonymizeAccountInTransaction,
    anonymizeStudentAccount,
    anonymizeStudentAccountInTransaction,
    buildAnonymousIdentity,
    buildAnonymousStudentIdentity,
    buildAnonymousTeacherIdentity,
    createAnonymizationRun,
    finalizeAnonymizationRun,
    parseStudentAnonymizationOptions,
    resolveRunStatus,
    runStudentAnonymization,
    selectCandidateStudents,
};
