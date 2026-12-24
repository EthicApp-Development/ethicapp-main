/* global structuredClone */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { URL } from "node:url";
import { Validator } from "@cfworker/json-schema";

// The activity documents of the generic item model, ethicapp-activity-export/v2
// (#1379, epic #1364 decision G), which the ethicapp-takeout/v2 manifest
// names as an activityFormat; see canonical-schemas/takeout/README.md.
const TAKEOUT_URL = new URL("../", import.meta.url);
const SCHEMAS_URL = new URL("../", TAKEOUT_URL);
const EXAMPLES_URL = new URL("examples/ethicapp-activity-export-v2/", TAKEOUT_URL);

const NAME = "ethicapp-activity-export-v2";

function readJson(url) {
    return JSON.parse(readFileSync(url, "utf8"));
}

function compile(schema) {
    return new Validator(schema, "2020-12", false);
}

const schema = readJson(new URL(`${NAME}.schema.json`, TAKEOUT_URL));
const v1Schema = readJson(new URL("ethicapp-activity-export-v1.schema.json", TAKEOUT_URL));
const validator = compile(schema);
const designValidator = compile(readJson(new URL("design/ethicapp-design-v2.schema.json", SCHEMAS_URL)));
const decisionValidator = compile(readJson(
    new URL("ai-additions/mediation-decision.v1.schema.json", SCHEMAS_URL)
));

// An item schema id <type>/v<n> or <type>-response/v<n> lives at
// items/<type>/{definition,response}-v<n>.schema.json.
const itemValidators = new Map();
function itemValidator(schemaId) {
    if (!itemValidators.has(schemaId)) {
        const [name, version] = schemaId.split("/");
        const response = name.endsWith("-response");
        const type = response ? name.slice(0, -"-response".length) : name;
        const file = `items/${type}/${response ? "response" : "definition"}-${version}.schema.json`;
        itemValidators.set(schemaId, compile(readJson(new URL(file, SCHEMAS_URL))));
    }
    return itemValidators.get(schemaId);
}

const examples = readdirSync(EXAMPLES_URL)
    .filter(file => file.endsWith(".json"))
    .sort()
    .map(file => ({ file, document: readJson(new URL(file, EXAMPLES_URL)) }));

const exampleDocument = () => structuredClone(examples[0].document);

// Leaf errors only: oneOf/allOf wrappers repeat them without detail.
function describeErrors(result) {
    return result.errors
        .filter(error => !/subschema|does not match schema|Items did not match/u.test(error.error))
        .map(error => `${error.instanceLocation}: ${error.error}`)
        .join("\n");
}

function assertValid(document, label, against = validator) {
    const result = against.validate(document);
    assert.equal(result.valid, true, `${label} should be valid:\n${describeErrors(result)}`);
}

function assertInvalid(document, label) {
    assert.equal(validator.validate(document).valid, false, `${label} should be invalid`);
}

const phaseOf = (document, number) => document.phases.find(phase => phase.number === number);
const teamPhase = document => document.phases.find(phase => phase.mode === "team");
const supersededInstance = document => teamPhase(document).itemInstances
    .find(instance => instance.superseded);
const decisionOf = document => document.aiServices.mediationDecisions[0];

// ─── The schema ──────────────────────────────────────────────────────────────

test(`${NAME} is a draft 2020-12 schema with the repository's $id convention`, () => {
    assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
    assert.equal(schema.$id, `https://schemas.ethicapp.local/takeout/${NAME}.schema.json`);
    assert.equal(schema.properties.schemaVersion.const, "ethicapp-activity-export/v2");
    assert.equal(schema.properties.kind.const, v1Schema.properties.kind.const);
    assert.equal(schema.additionalProperties, false);
});

test(`${NAME} validates every example`, () => {
    assert.ok(examples.length > 0, `${NAME} has no example`);
    for (const { file, document } of examples) {
        assertValid(document, `${NAME}/${file}`);
    }
});

test(`${NAME} rejects the v1 schema version, unknown top-level keys and v1 shapes`, () => {
    const document = exampleDocument();
    assertInvalid({ ...document, schemaVersion: "ethicapp-activity-export/v1" }, "the v1 schema version");
    assertInvalid({ ...document, visibility: "public" }, "an unknown key");
    assertInvalid({ ...document, design: { ...document.design, designType: "semantic_differential" } },
        "a v1 design type");
    assertValid(document, "the example itself");
    assert.equal(validate(v1Schema, document), false, "a v2 document is not a v1 document");
});

function validate(schemaDocument, document) {
    return compile(schemaDocument).validate(document).valid;
}

test("the session, participants, groups, clock, chat author and finalization are v1's", () => {
    for (const name of ["localId", "nullableLocalId", "uuid", "nullableUuid", "dateTime",
        "nullableDateTime", "nullableText", "session", "participant", "phaseClock", "group",
        "chatAuthor", "aiServices", "finalization"]) {
        assert.deepEqual(schema.$defs[name], v1Schema.$defs[name], `$defs.${name}`);
    }
});

// ─── Participants: no email ──────────────────────────────────────────────────

test("an activity document carries no email", () => {
    for (const { file, document } of examples) {
        assert.equal(JSON.stringify(document).includes("@"), false, `${file} has no "@"`);
    }
    const document = exampleDocument();
    const withEmail = structuredClone(document);
    withEmail.participants[0].email = "camila.fuentes@example.com";
    assertInvalid(withEmail, "a participant's email");
    const withDevice = structuredClone(document);
    withDevice.participants[0].device = "Mozilla/5.0";
    assertInvalid(withDevice, "a participant's device");
    const authorWithEmail = structuredClone(document);
    authorWithEmail.chatMessages[0].author.email = "camila.fuentes@example.com";
    assertInvalid(authorWithEmail, "a chat author's email");
});

// ─── Design snapshot ─────────────────────────────────────────────────────────

test("the design is the activity's snapshot, an ethicapp-design/v2 document", () => {
    for (const { file, document } of examples) {
        assertValid(document.design.snapshot, `${file} design.snapshot`, designValidator);
        assert.equal(document.design.title, document.design.snapshot.title);
        assert.equal(document.design.schemaVersion, document.design.snapshot.schemaVersion);
        for (const phase of document.phases) {
            assert.equal(phase.designPhaseKey, document.design.snapshot.phases[phase.number - 1].key,
                `phase ${phase.number} runs the snapshot's phase of its number`);
            const itemKeys = new Set(document.design.snapshot.phases[phase.number - 1].items
                .map(item => item.key));
            for (const instance of phase.itemInstances) {
                assert.ok(itemKeys.has(instance.itemKey), `${instance.id} is an item of its phase`);
            }
        }
    }
});

test("a design always has its snapshot and the snapshot's schema version (V57)", () => {
    const document = exampleDocument();
    const without = { ...document.design, snapshot: null, title: null, schemaVersion: null };
    assertInvalid({ ...document, design: without }, "a design without a snapshot");
    assertInvalid({ ...document, design: { ...document.design, schemaVersion: null } },
        "a snapshot without its schema version");
    assertInvalid({ ...document, design: { ...document.design, snapshot: { title: "x", phases: [] } } },
        "a snapshot without schemaVersion");
    const { snapshot, ...withoutSnapshotKey } = document.design;
    assert.ok(snapshot);
    assertInvalid({ ...document, design: withoutSnapshotKey }, "a design without the snapshot key");
});

// ─── Item instances ──────────────────────────────────────────────────────────

test("item instances follow their definition schemas, superseded ones included and marked", () => {
    for (const { file, document } of examples) {
        for (const phase of document.phases) {
            for (const instance of phase.itemInstances) {
                assert.equal(instance.definitionSchema.split("/")[0], instance.itemType);
                assertValid(instance.definition, `${file} item instance ${instance.id}`,
                    itemValidator(instance.definitionSchema));
            }
        }
    }
    const document = exampleDocument();
    const superseded = supersededInstance(document);
    assert.ok(superseded, "the example has a superseded instance");
    const replacement = teamPhase(document).itemInstances
        .find(instance => instance.itemKey === superseded.itemKey && !instance.superseded);
    assert.ok(replacement.revision > superseded.revision, "its replacement has a later revision");
});

test("superseded and supersededAt agree", () => {
    const document = exampleDocument();
    const instances = teamPhase(document).itemInstances;
    const current = instances.find(instance => !instance.superseded);
    const superseded = instances.find(instance => instance.superseded);
    const withInstance = (instance) => {
        const changed = structuredClone(document);
        teamPhase(changed).itemInstances = [instance];
        return changed;
    };
    assertInvalid(withInstance({ ...superseded, supersededAt: null }), "superseded without a time");
    assertInvalid(withInstance({ ...current, supersededAt: superseded.supersededAt }),
        "a time on an instance not superseded");
    assertInvalid(withInstance({ ...current, revision: 0 }), "revision 0");
    assertInvalid(withInstance({ ...current, position: -1 }), "a negative position");
    assertInvalid(withInstance({ ...current, definitionSchema: "semantic-differential" }),
        "a definition schema without version");
    assertInvalid(withInstance({ ...current, itemType: "Semantic Differential" }),
        "an item type that is not an id");
    assertInvalid(withInstance({ ...current, definition: null }), "a missing definition");
});

// ─── Corrections and restarts (epic #1414, #1421) ────────────────────────────

const correctedInstance = document => teamPhase(document).itemInstances
    .find(instance => instance.revisions.length > 0);

test("a corrected instance lists every revision from 1, the last one its definition", () => {
    for (const { file, document } of examples) {
        for (const instance of document.phases.flatMap(phase => phase.itemInstances)) {
            const { revisions } = instance;
            if (revisions.length === 0) {
                assert.equal(instance.revision, 1, `${file} instance ${instance.id} was never corrected`);
                continue;
            }
            assert.deepEqual(revisions.map(revision => revision.revision),
                Array.from({ length: instance.revision }, (_, index) => index + 1),
                `${file} instance ${instance.id} lists revisions 1 to ${instance.revision}`);
            assert.deepEqual(revisions.at(-1).definition, instance.definition);
            assert.equal(revisions[0].reason, null, "revision 1 has no reason");
            const times = revisions.map(revision => Date.parse(revision.correctedAt));
            assert.deepEqual([...times].sort((a, b) => a - b), times, "revisions in time order");
            for (const revision of revisions) {
                assertValid(revision.definition, `${file} instance ${instance.id} revision ${revision.revision}`,
                    itemValidator(instance.definitionSchema));
            }
        }
    }
    const document = exampleDocument();
    const corrected = correctedInstance(document);
    assert.ok(corrected, "the example has a corrected instance");
    assert.notEqual(corrected.revisions[0].definition.q_text, corrected.definition.q_text);
    const answered = document.responses.filter(response => response.itemInstanceId === corrected.id);
    assert.ok(answered.length > 0 && answered.every(response => corrected.revisions
        .some(revision => revision.revision === response.itemRevision)),
    "each response names a listed revision");
});

test("a revision has its number, definition and time, and no corrector", () => {
    const document = exampleDocument();
    const [first, second] = correctedInstance(document).revisions;
    const withRevisions = (revisions) => {
        const changed = structuredClone(document);
        correctedInstance(changed).revisions = revisions;
        return changed;
    };
    assertValid(withRevisions([first, second]), "the example's revisions");
    assertInvalid(withRevisions([{ ...first, revision: 0 }, second]), "revision 0");
    assertInvalid(withRevisions([first, { ...second, correctedAt: null }]), "a revision without its time");
    assertInvalid(withRevisions([first, { ...second, definition: "text" }]),
        "a definition that is not an object");
    assertInvalid(withRevisions([first, { ...second, correctedBy: 50 }]), "a corrector");
    const { reason, ...withoutReason } = second;
    assert.ok(reason);
    assertInvalid(withRevisions([first, withoutReason]), "a revision without its reason key");
});

test("restarts name a phase and match the instances and rooms they replaced by time", () => {
    for (const { file, document } of examples) {
        for (const restart of document.restarts ?? []) {
            const phase = document.phases.find(candidate => candidate.id === restart.phaseId);
            assert.ok(phase, `${file} restart ${restart.id} names a phase of the document`);
            assert.equal(restart.phaseNumber, phase.number);
            const superseded = phase.itemInstances
                .filter(instance => instance.supersededAt === restart.restartedAt);
            const closed = phase.chatRooms.filter(room => room.closedAt === restart.restartedAt);
            assert.equal(superseded.length, restart.supersededInstances, `${file} superseded instances`);
            assert.equal(closed.length, restart.closedRooms, `${file} closed rooms`);
            assert.ok(phase.chatRooms.some(room => room.openedAt === restart.restartedAt),
                `${file} the restart opened a room`);
            assert.equal(phase.clock.startedAt, restart.restartedAt, `${file} the clock started again`);
        }
    }
    assert.equal(exampleDocument().restarts.length, 1, "the example has a restart");
});

test("a restart has its counts and the teacher's reason, and no one who restarted", () => {
    const document = exampleDocument();
    const [restart] = document.restarts;
    const withRestart = changed => ({ ...document, restarts: [changed] });
    assertValid(withRestart({ ...restart, reason: null }), "a restart without a reason");
    assertValid(withRestart({ ...restart, structuralCorrection: true }), "a structural correction");
    assertInvalid(withRestart({ ...restart, restartedBy: 50 }), "who restarted");
    assertInvalid(withRestart({ ...restart, cancelledJobs: -1 }), "a negative count");
    assertInvalid(withRestart({ ...restart, restartedAt: null }), "a restart without its time");
    assertInvalid(withRestart({ ...restart, structuralCorrection: null }), "an unknown cause");
    const { phaseNumber, ...withoutNumber } = restart;
    assert.ok(phaseNumber);
    assertInvalid(withRestart(withoutNumber), "a restart without its phase number");
});

test("a document written before #1421, without revisions or restarts, stays valid", () => {
    const document = exampleDocument();
    delete document.restarts;
    for (const instance of document.phases.flatMap(phase => phase.itemInstances)) {
        delete instance.revisions;
    }
    assertValid(document, "a document without revisions or restarts");
});

// ─── Responses ───────────────────────────────────────────────────────────────

test("responses follow their response schemas and keep every iteration", () => {
    const instances = document => new Map(document.phases
        .flatMap(phase => phase.itemInstances)
        .map(instance => [instance.id, instance]));
    for (const { file, document } of examples) {
        const byId = instances(document);
        for (const response of document.responses) {
            const instance = byId.get(response.itemInstanceId);
            assert.ok(instance, `${file} response ${response.id} answers an item instance`);
            assert.equal(response.responseSchema.split("/")[0], `${instance.itemType}-response`);
            assert.ok(response.itemRevision <= instance.revision);
            assertValid(response.body, `${file} response ${response.id}`,
                itemValidator(response.responseSchema));
        }
    }
    const document = exampleDocument();
    const iterations = document.responses
        .filter(response => response.itemInstanceId === document.responses[0].itemInstanceId
            && response.participantId === document.responses[0].participantId)
        .map(response => response.iteration);
    assert.deepEqual(iterations, [1, 2], "a resubmission is a second iteration");
    assert.ok(document.responses.some(response => response.itemInstanceId === supersededInstance(document).id),
        "a superseded instance keeps its responses");
});

test("a response has its schema, revision and iteration", () => {
    const document = exampleDocument();
    const withResponse = response => ({ ...document, responses: [response] });
    const [response] = document.responses;
    assertInvalid(withResponse({ ...response, iteration: 0 }), "iteration 0");
    assertInvalid(withResponse({ ...response, itemRevision: null }), "no revision");
    assertInvalid(withResponse({ ...response, responseSchema: "semantic-differential/v1" }),
        "a definition schema as response schema");
    assertInvalid(withResponse({ ...response, body: "2" }), "a body that is not an object");
    assertInvalid(withResponse({ ...response, participantId: null }), "no participant");
    assertInvalid(withResponse({ ...response, value: 2 }), "a v1 value");
    assertValid(withResponse({ ...response, groupId: null }), "a response outside a group");
});

// ─── Chat ────────────────────────────────────────────────────────────────────

test("chat messages belong to rooms of their phases and reply within their room", () => {
    for (const { file, document } of examples) {
        const rooms = new Map(document.phases.flatMap(phase => phase.chatRooms
            .map(room => [room.id, { ...room, phase }])));
        const messages = new Map(document.chatMessages.map(message => [message.id, message]));
        for (const message of document.chatMessages) {
            const room = rooms.get(message.chatRoomId);
            assert.ok(room, `${file} message ${message.id} is in a room`);
            assert.ok(room.phase.groups.some(group => group.id === room.groupId));
            if (message.itemInstanceId !== null) {
                assert.ok(room.phase.itemInstances.some(item => item.id === message.itemInstanceId),
                    `${file} message ${message.id} is about an item of its room's phase`);
            }
            if (message.replyToId !== null) {
                assert.equal(messages.get(message.replyToId)?.chatRoomId, message.chatRoomId);
            }
        }
    }
    const document = exampleDocument();
    const kinds = new Set(document.chatMessages.map(message => message.author.kind));
    assert.deepEqual([...kinds].sort(), ["external_agent", "participant", "teacher"]);
    assert.ok(teamPhase(document).chatRooms.some(room => room.closedAt !== null), "a closed room");
});

test("a chat message has its room, content type and author", () => {
    const document = exampleDocument();
    const withMessage = message => ({ ...document, chatMessages: [message] });
    const agent = document.chatMessages.find(message => message.author.kind === "external_agent");
    assert.equal(agent.contentType, "text/markdown");
    assert.ok(agent.author.name);
    assertInvalid(withMessage({ ...agent, contentType: "text/html" }), "an unknown content type");
    assertInvalid(withMessage({ ...agent, chatRoomId: null }), "a message without a room");
    assertInvalid(withMessage({ ...agent, content: null }), "a message without content");
    assertInvalid(withMessage({ ...agent, groupId: 880 }), "a v1 group id");
    assertInvalid(withMessage({ ...agent, author: { kind: "external_agent", serviceId: "polyadic" } }),
        "an agent without its name");
});

// ─── AI services ─────────────────────────────────────────────────────────────

test("AI service results and mediation decisions refer to the document's rows", () => {
    for (const { file, document } of examples) {
        const ids = {
            itemInstanceId: new Set(document.phases.flatMap(p => p.itemInstances.map(i => i.id))),
            responseId:     new Set(document.responses.map(response => response.id)),
            chatMessageId:  new Set(document.chatMessages.map(message => message.id)),
            chatRoomId:     new Set(document.phases.flatMap(p => p.chatRooms.map(room => room.id))),
            phaseId:        new Set(document.phases.map(phase => phase.id)),
            participantId:  new Set(document.participants.map(participant => participant.id)),
        };
        const resultIds = new Set(document.aiServices.results.map(result => result.id));
        for (const result of document.aiServices.results) {
            for (const [key, known] of Object.entries(ids)) {
                if (result[key] !== null) {
                    assert.ok(known.has(result[key]), `${file} result ${result.id} ${key}`);
                }
            }
        }
        for (const message of document.chatMessages) {
            if (message.externalServiceResultId !== null) {
                assert.ok(resultIds.has(message.externalServiceResultId));
            }
        }
        for (const decision of document.aiServices.mediationDecisions) {
            assertValid(decision.record, `${file} decision ${decision.decisionId}`, decisionValidator);
            assert.equal(decision.record.decisionId, decision.decisionId);
            assert.ok(ids.chatRoomId.has(decision.chatRoomId));
            for (const link of decision.messages) {
                assert.ok(ids.chatMessageId.has(link.chatMessageId), `${file} decision message`);
            }
            const topics = new Set((decision.record.topicCoverage?.topics ?? []).map(topic => topic.id));
            for (const link of decision.messages.filter(entry => entry.role === "evidence")) {
                assert.ok(topics.has(link.topicId), `${link.topicId} is a topic of the record`);
            }
        }
    }
    const document = exampleDocument();
    assert.deepEqual(
        [...new Set(decisionOf(document).messages.map(link => link.role))].sort(),
        ["evidence", "intervention", "window"]
    );
    assert.ok(document.aiServices.results.some(result => result.responseId !== null),
        "a result of a response");
    assert.ok(document.aiServices.results.some(result => result.chatRoomId !== null),
        "a result of a room");
});

test("a decision message has a role, and a topic exactly when it is evidence", () => {
    const document = exampleDocument();
    const withLinks = (links) => {
        const changed = structuredClone(document);
        decisionOf(changed).messages = links;
        return changed;
    };
    assertValid(withLinks([]), "a decision that names no message of EthicApp");
    assertInvalid(withLinks([{ chatMessageId: 6102, role: "evidence", topicId: null }]),
        "evidence without its topic");
    assertInvalid(withLinks([{ chatMessageId: 6102, role: "window", topicId: "T1" }]),
        "a window message with a topic");
    assertInvalid(withLinks([{ chatMessageId: 6102, role: "evidence", topicId: "topic-1" }]),
        "a topic id that is not T<n>");
    assertInvalid(withLinks([{ chatMessageId: 6102, role: "reply", topicId: null }]),
        "an unknown role");
    assertInvalid(withLinks([{ chatMessageId: null, role: "window", topicId: null }]),
        "a link without its message");
});

test("results and decisions use references, not the v1 polymorphic ids", () => {
    const document = exampleDocument();
    const [result] = document.aiServices.results;
    const withResult = changed => ({
        ...document,
        aiServices: { ...document.aiServices, results: [changed] },
    });
    assertInvalid(withResult({ ...result, questionId: 7301 }), "a v1 question id");
    assertInvalid(withResult({ ...result, source: null }), "a v1 source");
    assertInvalid(withResult({ ...result, raw_payload: {} }), "a raw payload");
    const decision = decisionOf(document);
    const withDecision = changed => ({
        ...document,
        aiServices: { ...document.aiServices, mediationDecisions: [changed] },
    });
    assertInvalid(withDecision({ ...decision, windowChatMessageIds: [6102] }), "V46 window ids");
    const { messages, ...withoutMessages } = decision;
    assert.ok(messages.length > 0);
    assertInvalid(withDecision(withoutMessages), "a decision without its messages");
});

test("phases carry their groups, item instances and rooms", () => {
    const document = exampleDocument();
    const individual = phaseOf(document, 1);
    assert.equal(individual.chatRooms.length, 0);
    assert.ok(individual.itemInstances.length > 1);
    const { itemInstances, ...withoutInstances } = individual;
    assert.ok(itemInstances);
    assertInvalid({ ...document, phases: [withoutInstances] }, "a phase without item instances");
    assertInvalid({ ...document, phases: [{ ...individual, items: [] }] }, "v1 phase items");
});
