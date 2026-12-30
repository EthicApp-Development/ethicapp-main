// A small takeout package for the takeout import tests: an
// `ethicapp-takeout/v2` zip with one design and nothing else, written in
// memory as canonical-schemas/takeout/README.md describes it. Each package
// has a new design UUID, so its import always adds a design; its title tells
// the test's design apart.
import { randomUUID } from "node:crypto";
import { crc32 } from "node:zlib";
import { designDocument, individualPhase, semanticDifferentialItem } from "./design-api.js";

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;
const VERSION = 20;
// Bit 11: names are UTF-8.
const UTF8_NAMES = 0x0800;
const METHOD_STORED = 0;
// 2026-01-01 00:00 in MS-DOS time and date.
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/**
 * A zip of `files`, `[{ path, content }]` with Buffer contents, every entry
 * stored without compression.
 */
export function zipFiles(files) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const { path, content } of files) {
        const name = Buffer.from(path, "utf8");
        const checksum = crc32(content);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(LOCAL_HEADER, 0);
        local.writeUInt16LE(VERSION, 4);
        local.writeUInt16LE(UTF8_NAMES, 6);
        local.writeUInt16LE(METHOD_STORED, 8);
        local.writeUInt16LE(DOS_TIME, 10);
        local.writeUInt16LE(DOS_DATE, 12);
        local.writeUInt32LE(checksum, 14);
        local.writeUInt32LE(content.length, 18);
        local.writeUInt32LE(content.length, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);
        locals.push(local, name, content);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(CENTRAL_HEADER, 0);
        central.writeUInt16LE(VERSION, 4);
        central.writeUInt16LE(VERSION, 6);
        central.writeUInt16LE(UTF8_NAMES, 8);
        central.writeUInt16LE(METHOD_STORED, 10);
        central.writeUInt16LE(DOS_TIME, 12);
        central.writeUInt16LE(DOS_DATE, 14);
        central.writeUInt32LE(checksum, 16);
        central.writeUInt32LE(content.length, 20);
        central.writeUInt32LE(content.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, name);

        offset += local.length + name.length + content.length;
    }

    const directory = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(END_OF_DIRECTORY, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, directory, end]);
}

function jsonFile(path, document) {
    return { path, content: Buffer.from(JSON.stringify(document, null, 2), "utf8") };
}

/**
 * An `ethicapp-takeout/v2` package with one complete design titled `title`,
 * without a case, under a new UUID. Returns `{ name, mimeType,
 * buffer, designUuid }`, ready for a file chooser.
 */
export function takeoutPackageWithDesign(title) {
    const designUuid = randomUUID();
    const directory = `designs/${designUuid}`;
    const document = designDocument(title, [
        individualPhase("Answer on your own.", [semanticDifferentialItem("An imported question")]),
    ]);
    const envelope = {
        schemaVersion: "takeout-design-envelope/v2",
        kind:          "ethicapp_takeout_design_envelope",
        designUuid,
        title,
        author:        "Teacher Suite",
        case:          null,
        languageCode:  "en_US",
        licenseCode:   "CC-BY-4.0",
        attribution:   null,
        tags:          [],
        archived:      false,
        createdAt:     new Date().toISOString(),
        lineage:       {
            originalDesignUuid:     null,
            importedFromDesignUuid: null,
            sourceTitle:            null,
            sourceAuthor:           null,
            sourceLicenseCode:      null,
        },
        document: `${directory}/design.json`,
    };
    const entries = [
        jsonFile(`${directory}/envelope.json`, envelope),
        jsonFile(`${directory}/design.json`, document),
    ];
    const manifest = {
        schemaVersion:  "takeout-manifest/v2",
        kind:           "ethicapp_takeout_manifest",
        format:         "ethicapp-takeout/v2",
        generatedAt:    new Date().toISOString(),
        source:         { baseUrl: "https://ethicapp.example.org" },
        teacher:        { name: "Teacher Suite" },
        activityFormat: "ethicapp-activity-export/v2",
        entries:        [
            { path: entries[0].path, kind: "design_envelope", mediaType: "application/json" },
            { path: entries[1].path, kind: "design_document", mediaType: "application/json" },
        ],
        designs: [{
            designUuid,
            title,
            exported:           true,
            document:           envelope.document,
            storedFormat:       "ethicapp-design/v2",
            upgradeWarnings:    [],
            complete:           true,
            completenessErrors: [],
        }],
    };
    return {
        name:     `takeout-${designUuid}.zip`,
        mimeType: "application/zip",
        buffer:   zipFiles([jsonFile("manifest.json", manifest), ...entries]),
        designUuid,
    };
}
