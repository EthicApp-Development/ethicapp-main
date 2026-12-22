// Integration tests for the takeout package (#1302, epic #1296;
// ethicapp-takeout/v2, #1332), against a real PostgreSQL database with every
// migration applied and a temporary uploads root. A teacher with an uploaded
// and rendered case, a seeded case, a copy that shares its source's PDF, a
// rendered case whose PDF is gone, v2 designs (a complete semantic
// differential, a converted ranking design and the canonical seed designs), a v1 design the cutover left,
// a stored design without the v2 shape, and two finished activities of the
// generic item model, one launched before its design was edited, gets a
// package built by the processor; it is
// unzipped, and every JSON entry (each design document against the design v2
// schema and the item type registry) and every path a document names is
// checked. The
// download is then asked for by its owner, another teacher, a student and
// without a session; expiry deletes the file. A request that forgetting an
// account deletes or expires while its package is built leaves no file, and
// the sweep deletes a partial file whose request was deleted.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. Each test uses accounts of its own; the rows it
// inserts are not removed.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { after, before, describe, it } from "node:test";
import { URL } from "node:url";
import express from "express";
import pg from "pg";

import { createTakeoutRouter } from "../../../controllers/takeout.js";
import { createOrphanSweep } from "../takeout-orphan-sweep.js";
import { createTakeoutPackageBuilder } from "../takeout-package-builder.js";
import { createTakeoutProcessor } from "../takeout-processor.js";
import { TakeoutRequestsStore } from "../takeout-requests.store.js";
import {
    ITEM_KEY,
    completeDesignV2,
    malformedDesignV2,
    rankingDesignV2,
} from "./takeout-design-fixtures.mjs";
import { readTakeoutPackage } from "./takeout-package-reader.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

const BASE_URL = "http://localhost:8080";

// The canonical seed designs, ethicapp-design/v2 documents since #1328.
const CANONICAL_SEEDS = JSON.parse(fs.readFileSync(
    new URL("../../../../../database/seeds/canonical-activities/manifest.json", import.meta.url),
    "utf8"
));
const silentLogger = { info() {}, warn() {}, error() {} };

let pool = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await query(sql, params))[0];

async function createUser(role, firstname, lastname) {
    return one(
        `INSERT INTO users (name, firstname, lastname, mail, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [`${firstname} ${lastname}`, firstname, lastname, `it-1302-${randomUUID()}@integration.test`, role]
    );
}

function writeUpload(root, relativePath, content) {
    fs.mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
    fs.writeFileSync(path.join(root, relativePath), content);
}

async function createCase(teacherId, { title, pdfPath, originalCaseId = null }) {
    return one(
        `INSERT INTO ethical_cases
            (title, author_firstname, author_lastname, author_email, pdf_path, creator,
             license_code, original_case_id, language_code)
         VALUES ($1, 'Ana', 'Rojas', 'ana.rojas@integration.test', $2, $3, 'CC-BY-4.0', $4::integer,
                 'es_CL')
         RETURNING id, case_uuid::text AS case_uuid`,
        [title, pdfPath, teacherId, originalCaseId]
    );
}

// A completed render of `caseRow`, as the PDF render worker stores it.
async function render(root, caseRow, pageCount) {
    const images = [];
    for (let page = 1; page <= pageCount; page += 1) {
        const relative = `cases/${caseRow.id}/rendered/page-${page}.png`;
        writeUpload(root, relative, Buffer.from(`\x89PNG page ${page} of ${caseRow.case_uuid}`));
        images.push({
            sequenceNumber: page,
            pageNumber:     page,
            contentType:    "image/png",
            width:          100,
            height:         120,
            url:            `/uploads/${relative}`,
            packagePath:    `rendered/page-${page}.png`,
            storagePath:    `/uploads/${relative}`,
            sha256:         "a".repeat(64),
            byteCount:      20,
        });
    }
    writeUpload(root, `cases/${caseRow.id}/representation.json`, JSON.stringify({
        schemaVersion: "case-document-representation/v1",
        kind:          "ethical_case_document",
        metadata:      {
            caseUuid:  caseRow.case_uuid,
            title:     "A rendered case",
            author:    { firstname: "Ana", lastname: "Rojas", email: "ana.rojas@integration.test" },
            createdAt: "2026-03-02T14:05:00.000Z",
            source:    {
                format:      "pdf",
                contentType: "application/pdf",
                pageCount,
                storagePath: `/uploads/cases/${caseRow.id}/case.pdf`,
                packagePath: "source/case.pdf",
            },
            imageRepresentation: {
                status:     "completed",
                format:     "png",
                resolution: { dpi: 150, unit: "dpi" },
            },
        },
        content: {
            text: { contentType: "text/plain", content: "The case text" },
            images,
        },
    }));
    await query(
        `INSERT INTO pdf_render_jobs (owner_type, owner_id, source_path, status, page_count,
                                      manifest_path)
         VALUES ('case', $1, $2, 'completed', $3, $4)`,
        [caseRow.id, `/uploads/cases/${caseRow.id}/case.pdf`, pageCount,
            `/uploads/cases/${caseRow.id}/representation.json`]
    );
}

async function createDesign(teacherId, document, caseId) {
    return one(
        `INSERT INTO designs (creator, design, case_id)
         VALUES ($1, $2::jsonb, $3)
         RETURNING id, design_uuid::text AS design_uuid`,
        [teacherId, JSON.stringify(document), caseId]
    );
}

// A finished activity of `designId`, launched with `snapshot` (the design
// as it was then): one team phase with `participants` in one group, the
// snapshot's item as an item instance, one response of the first
// participant and one chat message of the second.
async function finishedActivity(teacherId, designId, { name, snapshot, participants }) {
    const session = await one(
        `INSERT INTO sessions (name, descr, creator, time, status, type, finished_at)
         VALUES ($1, 'Integration', $2, now(), 3, 'T', now())
         RETURNING id`,
        [name, teacherId]
    );
    await query(
        `INSERT INTO activity (design, session, design_snapshot, design_schema_version)
         VALUES ($1, $2, $3::jsonb, $4)`,
        [designId, session.id, JSON.stringify(snapshot), snapshot.schemaVersion]
    );
    for (const participant of participants) {
        await query("INSERT INTO sesusers (sesid, uid) VALUES ($1, $2)", [session.id, participant]);
    }
    const phase = await one(
        `INSERT INTO stages (number, type, chat, sesid, question, prev_ans, grouping, started_at)
         VALUES (1, 'team', true, $1, 'Discuss', '[]', '2:random', now())
         RETURNING id`,
        [session.id]
    );
    const group = await one(
        "INSERT INTO teams (sesid, leader, stageid) VALUES ($1, $2, $3) RETURNING id",
        [session.id, participants[0], phase.id]
    );
    for (const [index, participant] of participants.entries()) {
        await query("INSERT INTO teamusers (tmid, uid, anon_mask) VALUES ($1, $2, $3)",
            [group.id, participant, String.fromCharCode(65 + index)]);
    }
    const [item] = snapshot.phases[0].items;
    const instance = await one(
        `INSERT INTO item_instances (session_id, phase_id, item_key, position, item_type,
                                     definition_schema, definition)
         VALUES ($1, $2, $3, 0, $4, $5, $6::jsonb)
         RETURNING id`,
        [session.id, phase.id, item.key, item.type, item.definitionSchema,
            JSON.stringify(item.definition)]
    );
    await query(
        `INSERT INTO responses (item_instance_id, user_id, group_id, response_schema, body,
                                item_revision)
         VALUES ($1, $2, $3, 'semantic-differential-response/v1', $4::jsonb, 1)`,
        [instance.id, participants[0], group.id,
            JSON.stringify({ value: 3, justification: "Report it." })]
    );
    const room = await one(
        "INSERT INTO chat_rooms (session_id, phase_id, group_id) VALUES ($1, $2, $3) RETURNING id",
        [session.id, phase.id, group.id]
    );
    await query("INSERT INTO chat_messages (chat_room_id, user_id, content) VALUES ($1, $2, 'I agree.')",
        [room.id, participants[1]]);
    return session.id;
}

async function serve(router, { requestPath, session }) {
    const app = express();
    app.use((req, res, next) => {
        req.session = session;
        next();
    });
    app.use(router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    try {
        const response = await fetch(`http://127.0.0.1:${server.address().port}${requestPath}`);
        return {
            status:  response.status,
            headers: response.headers,
            body:    Buffer.from(await response.arrayBuffer()),
        };
    } finally {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
}

describe("takeout package on PostgreSQL (#1302)", { skip: SKIP_REASON }, () => {
    let root;
    let store;
    let processor;
    let fixture;

    before(async () => {
        pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-it-takeout-package-"));
        store = new TakeoutRequestsStore({ dbQuery: query });
        processor = createTakeoutProcessor({
            store,
            uploadsRoot:  root,
            logger:       silentLogger,
            buildPackage: createTakeoutPackageBuilder({
                baseUrl: BASE_URL, dbQuery: query, uploadsPath: root, logger: silentLogger,
            }),
        });

        const teacher = await createUser("P", "Ana", "Rojas");
        const otherTeacher = await createUser("P", "Luis", "Soto");
        const student = await createUser("A", "Camila", "Fuentes");
        const classmate = await createUser("A", "Jordan", "Lee");

        // An uploaded case, rendered.
        const uploaded = await createCase(teacher.id, { title: "Uploaded", pdfPath: "/uploads/cases/pending.pdf" });
        await query("UPDATE ethical_cases SET pdf_path = $2 WHERE id = $1",
            [uploaded.id, `/uploads/cases/${uploaded.id}/case.pdf`]);
        writeUpload(root, `cases/${uploaded.id}/case.pdf`, `%PDF-1.7 uploaded ${uploaded.case_uuid}`);
        await render(root, uploaded, 2);

        // A seeded case, its PDF in seed-assets, not rendered.
        const seedName = `seeded-${randomUUID()}.pdf`;
        writeUpload(root, `seed-assets/${seedName}`, "%PDF-1.7 seeded");
        const seeded = await createCase(teacher.id, { title: "Seeded", pdfPath: `/uploads/seed-assets/${seedName}` });

        // A copy whose PDF copy failed: it points to its source's PDF.
        const copy = await createCase(teacher.id, {
            title:          "Copy",
            pdfPath:        `/uploads/cases/${uploaded.id}/case.pdf`,
            originalCaseId: uploaded.id,
        });

        // A rendered case whose PDF can no longer be read.
        const lostPdf = await createCase(teacher.id, { title: "Lost PDF", pdfPath: "/uploads/cases/0/gone.pdf" });
        await render(root, lostPdf, 1);

        const validDesign = await createDesign(teacher.id, completeDesignV2({ title: "Valid" }), uploaded.id);
        // Stored without phases: not the v2 shape, so left out of the package.
        const leftOutDesign = await createDesign(teacher.id, malformedDesignV2(), seeded.id);
        // A v1 design the cutover left: converted in memory for the package.
        const leftoverDesign = await createDesign(teacher.id,
            { type: "ranking", metainfo: { title: "Old stakeholders", author: "Ana Rojas" }, phases: [] },
            copy.id);

        await finishedActivity(teacher.id, validDesign.id, {
            name:         "Bridge, first section",
            snapshot:     completeDesignV2({ title: "Valid" }),
            participants: [student.id, classmate.id],
        });
        // Launched before the design was edited: the document holds the
        // snapshot, whatever the design is now.
        await finishedActivity(teacher.id, validDesign.id, {
            name:         "Bridge, pilot",
            snapshot:     completeDesignV2({ title: "Valid, as launched" }),
            participants: [student.id, classmate.id],
        });
        // A ranking design as the cutover converted it, which no activity
        // can use while the rankable list is not available.
        const rankingDesign = await createDesign(teacher.id, rankingDesignV2(), copy.id);

        // The canonical seed designs, as the teacher's own, without a case.
        const seedDesigns = [];
        for (const activity of CANONICAL_SEEDS.activities) {
            seedDesigns.push(await createDesign(teacher.id, activity.design, null));
        }

        const { request } = await store.createOrGetInProgress(teacher.id);
        assert.deepEqual(await processor.processDue({ userId: teacher.id }), { done: 1, retrying: 0, failed: 0 });

        fixture = {
            teacher, otherTeacher, student, uploaded, seeded, copy, lostPdf, validDesign,
            leftOutDesign, leftoverDesign, rankingDesign, seedDesigns, request, seedName,
        };
    });

    after(async () => {
        fs.rmSync(root, { recursive: true, force: true });
        await pool?.end();
    });

    async function requestRow(id) {
        return one(
            `SELECT status, file_path, size_bytes, downloaded_at
             FROM takeout_requests
             WHERE id = $1`,
            [id]
        );
    }

    it("builds a package whose every JSON entry validates and every named path is in it", async () => {
        const row = await requestRow(fixture.request.id);
        assert.equal(row.status, "ready");
        const bytes = fs.readFileSync(path.join(root, row.file_path));
        assert.equal(Number(row.size_bytes), bytes.length);
        assert.equal(fs.existsSync(path.join(root, `${row.file_path}.partial`)), false);

        const { manifest, files, json } = readTakeoutPackage(bytes);
        assert.deepEqual(manifest.source, { baseUrl: BASE_URL });
        assert.deepEqual(manifest.teacher, { name: "Ana Rojas" });
        assert.equal(JSON.stringify(manifest).includes("@"), false);

        const caseFiles = uuid => json(`cases/${uuid}/envelope.json`).files;
        const { uploaded, seeded, copy, lostPdf } = fixture;
        assert.deepEqual(caseFiles(uploaded.case_uuid), {
            pdf:            `cases/${uploaded.case_uuid}/source/case.pdf`,
            representation: `cases/${uploaded.case_uuid}/representation.json`,
            renderedPages:  [1, 2].map(page => `cases/${uploaded.case_uuid}/rendered/page-${page}.png`),
        });
        assert.equal(Buffer.from(files[`cases/${uploaded.case_uuid}/source/case.pdf`]).toString(),
            `%PDF-1.7 uploaded ${uploaded.case_uuid}`);
        assert.equal(json(`cases/${uploaded.case_uuid}/representation.json`).metadata.export.sourceInstance,
            BASE_URL);
        assert.equal(Buffer.from(files[`cases/${seeded.case_uuid}/source/case.pdf`]).toString(),
            "%PDF-1.7 seeded");
        assert.equal(caseFiles(seeded.case_uuid).representation, null);
        assert.equal(Buffer.from(files[`cases/${copy.case_uuid}/source/case.pdf`]).toString(),
            `%PDF-1.7 uploaded ${uploaded.case_uuid}`);

        // The rendered case without a readable PDF: its envelope only.
        assert.deepEqual(caseFiles(lostPdf.case_uuid), { pdf: null, representation: null, renderedPages: [] });
        assert.deepEqual(
            Object.keys(files).filter(name => name.startsWith(`cases/${lostPdf.case_uuid}/`)),
            [`cases/${lostPdf.case_uuid}/envelope.json`]
        );

        assert.equal(manifest.format, "ethicapp-takeout/v2");
        assert.equal(manifest.activityFormat, "ethicapp-activity-export/v2");
        const designs = Object.fromEntries(manifest.designs.map(design => [design.designUuid, design]));
        assert.equal(manifest.designs.length, 4 + CANONICAL_SEEDS.activities.length);
        for (const [index, seed] of fixture.seedDesigns.entries()) {
            const result = designs[seed.design_uuid];
            const stored = CANONICAL_SEEDS.activities[index].design;
            assert.deepEqual([result.exported, result.storedFormat, result.complete],
                [true, "ethicapp-design/v2", true], stored.title);
            assert.deepEqual(json(result.document), stored, "a canonical seed design goes out as stored");
            assert.equal(json(`designs/${seed.design_uuid}/envelope.json`).case, null);
        }

        const valid = designs[fixture.validDesign.design_uuid];
        assert.deepEqual([valid.exported, valid.storedFormat, valid.complete], [true, "ethicapp-design/v2", true]);
        assert.deepEqual(json(valid.document), completeDesignV2({ title: "Valid" }), "exported as stored");
        assert.equal(json(`designs/${fixture.validDesign.design_uuid}/envelope.json`).author, "Ana Rojas");

        const ranking = designs[fixture.rankingDesign.design_uuid];
        assert.deepEqual([ranking.exported, ranking.complete], [true, false]);
        assert.ok(ranking.completenessErrors.some(error => error.code === "item-type-unavailable"));

        const leftover = designs[fixture.leftoverDesign.design_uuid];
        assert.deepEqual([leftover.exported, leftover.storedFormat], [true, "ethicapp-v1"]);
        assert.equal(json(leftover.document).title, "Old stakeholders");
        assert.equal(Object.hasOwn(json(leftover.document), "metainfo"), false);
        assert.deepEqual(leftover.completenessErrors, [{ code: "no-phases", path: "/phases" }]);

        const leftOut = designs[fixture.leftOutDesign.design_uuid];
        assert.deepEqual([leftOut.exported, leftOut.storedFormat], [false, "ethicapp-design/v2"]);
        assert.ok(leftOut.errors.length > 0);
        assert.equal(Object.keys(files).some(name => name.includes(fixture.leftOutDesign.design_uuid)), false);

        const activities = manifest.entries.filter(entry => entry.kind === "activity_document");
        assert.deepEqual(activities.map(entry => json(entry.path).schemaVersion),
            ["ethicapp-activity-export/v2", "ethicapp-activity-export/v2"]);
        assert.deepEqual(activities.map(entry => json(entry.path).design.title),
            ["Valid", "Valid, as launched"], "the snapshots' root titles, in session order");
        for (const entry of activities) {
            const document = json(entry.path);
            assert.equal(document.design.designUuid, fixture.validDesign.design_uuid, entry.path);
            assert.deepEqual(document.phases[0].itemInstances.map(instance => instance.itemKey),
                [ITEM_KEY], entry.path);
            assert.equal(document.responses.length, 1, entry.path);
            assert.equal(document.chatMessages.length, 1, entry.path);
            assert.equal(document.participants.length, 2, entry.path);
        }
    });

    it("serves the download to its owner only, and records it", async () => {
        const router = createTakeoutRouter({ store, logger: silentLogger, uploadsRoot: root });
        const requestPath = `/takeout/${fixture.request.id}/download`;

        for (const session of [
            { uid: fixture.otherTeacher.id, role: "P" },
            { uid: fixture.student.id, role: "A" },
            { uid: fixture.teacher.id, role: "A" },
            {},
        ]) {
            const refused = await serve(router, { requestPath, session });
            assert.equal(refused.status, 404, JSON.stringify(session));
        }
        assert.equal((await serve(router, {
            requestPath: `/takeout/${randomUUID()}/download`,
            session:     { uid: fixture.teacher.id, role: "P" },
        })).status, 404);
        assert.equal((await serve(router, {
            requestPath,
            session: { uid: fixture.teacher.id, role: "P", impersonating: true },
        })).status, 403);
        assert.equal((await requestRow(fixture.request.id)).downloaded_at, null);

        const owner = await serve(router, { requestPath, session: { uid: fixture.teacher.id, role: "P" } });
        assert.equal(owner.status, 200);
        const row = await requestRow(fixture.request.id);
        assert.deepEqual(owner.body, fs.readFileSync(path.join(root, row.file_path)));
        assert.equal(owner.headers.get("cache-control"), "private, no-store");
        assert.match(owner.headers.get("content-disposition"),
            /^attachment; filename="ethicapp-takeout-\d{4}-\d{2}-\d{2}\.zip"$/);
        assert.notEqual(row.downloaded_at, null);
        readTakeoutPackage(owner.body);
    });

    it("stops serving an expired package and deletes its file", async () => {
        const router = createTakeoutRouter({ store, logger: silentLogger, uploadsRoot: root });
        const requestPath = `/takeout/${fixture.request.id}/download`;
        const { file_path: filePath } = await requestRow(fixture.request.id);
        await query(
            `UPDATE takeout_requests
             SET ready_at = now() - interval '8 days', expires_at = now() - interval '1 day'
             WHERE id = $1`,
            [fixture.request.id]
        );

        // Past its period, before the processor marks it expired.
        assert.equal((await serve(router, { requestPath, session: { uid: fixture.teacher.id, role: "P" } })).status, 404);

        await processor.processDue({ userId: fixture.teacher.id });

        const row = await requestRow(fixture.request.id);
        assert.equal(row.status, "expired");
        assert.equal(row.file_path, null);
        assert.equal(fs.existsSync(path.join(root, filePath)), false);
        assert.equal((await serve(router, { requestPath, session: { uid: fixture.teacher.id, role: "P" } })).status, 404);
    });

    for (const [name, forget] of [
        ["deletes", id => query("DELETE FROM takeout_requests WHERE id = $1", [id])],
        ["marks expired", id => query("UPDATE takeout_requests SET status = 'expired' WHERE id = $1", [id])],
    ]) {
        it(`leaves no file when forgetting the account ${name} the request while its package is built`, async () => {
            const teacher = await createUser("P", "Forgotten", "Teacher");
            const builder = createTakeoutPackageBuilder({
                baseUrl: BASE_URL, dbQuery: query, uploadsPath: root, logger: silentLogger,
            });
            let built = false;
            const forgetting = createTakeoutProcessor({
                store,
                uploadsRoot:  root,
                logger:       silentLogger,
                buildPackage: async (job) => {
                    await builder(job);
                    built = fs.statSync(job.outputPath).size > 0;
                    await forget(job.request.id);
                },
            });
            const { request } = await store.createOrGetInProgress(teacher.id);

            // The build succeeds; only recording it finds nothing in progress.
            assert.deepEqual(await forgetting.processDue({ userId: teacher.id }),
                { done: 1, retrying: 0, failed: 0 });
            assert.equal(built, true);

            const directory = path.join(root, "takeouts", String(teacher.id));
            assert.equal(fs.existsSync(directory), false);
            const row = await requestRow(request.id);
            assert.equal(row?.file_path ?? null, null);
        });
    }

    it("sweeps the partial file of a request deleted mid-build, and keeps one being built", async () => {
        const forgotten = await createUser("P", "Crashed", "Build");
        const building = await createUser("P", "Live", "Build");
        const partialOf = async (teacher) => {
            const { request } = await store.createOrGetInProgress(teacher.id);
            const [claimed] = await store.claimDue({ limit: 1, leaseMs: 60 * 60 * 1000, userId: teacher.id });
            assert.equal(claimed.id, request.id);
            const filePath = path.join(root, "takeouts", String(teacher.id), `${request.id}.zip.partial`);
            fs.mkdirSync(path.dirname(filePath), { recursive: true });
            fs.writeFileSync(filePath, "partial package");
            const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
            fs.utimesSync(filePath, old, old);
            return { request, filePath };
        };
        // The process died mid-build; the account was then forgotten.
        const crashed = await partialOf(forgotten);
        await query("DELETE FROM takeout_requests WHERE id = $1", [crashed.request.id]);
        const live = await partialOf(building);

        const sweep = createOrphanSweep({ store, uploadsRoot: root, logger: silentLogger });
        const { deleted } = await sweep();

        assert.ok(deleted >= 1);
        assert.equal(fs.existsSync(crashed.filePath), false);
        assert.equal(fs.existsSync(path.dirname(crashed.filePath)), false);
        assert.equal(fs.existsSync(live.filePath), true);
    });
});
