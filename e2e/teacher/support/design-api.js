// Designs and cases through the application's own HTTP API: the test data the
// designs tests start from, and the stored state they check after acting in
// the browser. Requests use the teacher's signed-in request context.
import { randomUUID } from "node:crypto";

async function json(response, label) {
    if (!response.ok()) {
        throw new Error(`${label} answered ${response.status()}: ${await response.text()}`);
    }
    return response.json();
}

/** A five-point semantic differential item with its own poles. */
export function semanticDifferentialItem(text, { left = "Left pole", right = "Right pole" } = {}) {
    return {
        key:              randomUUID(),
        type:             "semantic-differential",
        definitionSchema: "semantic-differential/v1",
        definition:       {
            q_text:        text,
            l_pole:        left,
            r_pole:        right,
            points:        5,
            just_required: true,

            justification_minimum_length_required: true,
            min_just_length:                       10,
        },
    };
}

/** An individual phase without chat. */
export function individualPhase(instructions, items) {
    return {
        key:                randomUUID(),
        mode:               "individual",
        chat:               false,
        anonymous:          false,
        stdntAmount:        3,
        grouping_algorithm: null,
        instructions,
        prevPhasesResponse: [],
        items,
    };
}

/** A team phase with chat that groups three participants at random. */
export function teamPhase(instructions, items) {
    return {
        ...individualPhase(instructions, items),
        mode:               "team",
        chat:               true,
        grouping_algorithm: "random",
    };
}

/** An `ethicapp-design/v2` document with these phases. */
export function designDocument(title, phases) {
    return {
        schemaVersion: "ethicapp-design/v2",
        title,
        description:   "Created by the teacher browser suite (e2e/teacher).",
        phases,
    };
}

/**
 * Enables the development mock AI service `serviceId` in `phase`, with its
 * items as the context the service receives. Returns the phase.
 */
export function withAiService(phase, serviceId) {
    return {
        ...phase,
        externalServices: {
            enabledServiceIds: [serviceId],
            configurations:    {},
            contextItemKeys:   phase.items.map(item => item.key),
        },
    };
}

/**
 * Saves `design` as a design of the teacher's, with its case (`caseId`) and
 * language (`languageCode`) when given; resolves with its id.
 */
export async function createDesign(teacher, design, { caseId = null, languageCode } = {}) {
    const data = { design, caseId };
    if (languageCode) {
        data.languageCode = languageCode;
    }
    const body = await json(await teacher.post("/designs", { data }), "POST /designs");
    return body.id;
}

/**
 * The stored design as GET /designs/:id answers it: `{ design, caseId,
 * visibility, archived, inUse, complete, contentRevision, ... }`, or null
 * when the teacher cannot read it (404).
 */
export async function getDesign(teacher, designId) {
    const response = await teacher.get(`/designs/${designId}`);
    if (response.status() === 404) {
        return null;
    }
    const body = await json(response, "GET /designs/:id");
    return body.result;
}

/** Every design the teacher can list (GET /designs). */
export async function listDesigns(teacher) {
    const body = await json(await teacher.get("/designs"), "GET /designs");
    return body.result;
}

/** The teacher's designs whose title is exactly `title`, newest first. */
export async function designsTitled(teacher, title) {
    return (await listDesigns(teacher))
        .filter(design => design.userOwned === true && design.design?.title === title)
        .sort((left, right) => right.id - left.id);
}

/**
 * Saves a new document for the design, as another tab or a carried activity
 * correction would, sending `expectedContentRevision`. Resolves with the new
 * content revision.
 */
export async function saveDesign(teacher, designId, design, { expectedContentRevision } = {}) {
    const body = await json(await teacher.patch(`/designs/${designId}`, {
        data: { design, expectedContentRevision },
    }), "PATCH /designs/:id");
    return body.contentRevision;
}

/** Shares the design with other teachers, or stops sharing it. */
export async function toggleDesignShared(teacher, designId) {
    return json(await teacher.patch(`/designs/${designId}/toggle_public`),
        "PATCH /designs/:id/toggle_public");
}

/** Archives or restores the design. */
export async function setDesignArchived(teacher, designId, archived) {
    return json(await teacher.patch(`/designs/${designId}/archive`, { data: { archived } }),
        "PATCH /designs/:id/archive");
}

// The smallest well-formed PDF with one blank page, so the render worker
// has a real document to convert.
function blankPdf() {
    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >>",
    ];
    let text = "%PDF-1.4\n";
    const offsets = objects.map((object, index) => {
        const offset = text.length;
        text += `${index + 1} 0 obj\n${object}\nendobj\n`;
        return offset;
    });
    const xref = text.length;
    text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    text += offsets.map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
    text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(text, "latin1");
}

/**
 * Creates a private case of the teacher's with a one-page PDF and a
 * license, as the case form does; resolves with its id.
 */
export async function createCase(teacher, title) {
    const body = await json(await teacher.post("/cases", {
        multipart: {
            title,
            authors: JSON.stringify([{
                authorFirstname: "Teacher",
                authorLastname:  "Suite",
                authorEmail:     "teacher-suite@example.com",
            }]),
            visibility:    "private",
            license_code:  "CC-BY-4.0",
            rights_status: "own_work",
            language_code: "es_CL",
            pdf:           { name: "case.pdf", mimeType: "application/pdf", buffer: blankPdf() },
        },
    }), "POST /cases");
    return body.result.id;
}

/** The stored case as GET /cases/:id answers it. */
export async function getCase(teacher, caseId) {
    const body = await json(await teacher.get(`/cases/${caseId}`), "GET /cases/:id");
    return body.result;
}
