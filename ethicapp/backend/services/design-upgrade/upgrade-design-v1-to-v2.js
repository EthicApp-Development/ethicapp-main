// upgradeDesignV1ToV2 (#1324, epic #1321): converts a stored v1 design
// document (canonical-schemas/ethicapp-v1.schema.json) into an
// `ethicapp-design/v2` document. The cutover script, the canonical seeds and
// the takeout import call it. It does no I/O and changes nothing in its
// input; apart from the generated keys, the same input always gives the same
// output.
//
// - Every phase and every item gets a key from `options.newKey`. Keys are
//   generated in a fixed order: all phase keys first, in phase order; then,
//   phase by phase, each item's key, and for a rankable list its elements'
//   keys after its own.
// - Each semantic differential question becomes a semantic-differential/v1
//   item; each ranking phase becomes one rankable-list/v1 item, whose elements
//   are its roles (convert-items.js).
// - `prevPhasesResponse` phase numbers become phase keys, and each phase's AI
//   service configuration gets every item of the phase as context
//   (convert-phase.js).
// - `title` comes from `metainfo.title` when it is a non-empty string, else
//   from the root `title`: every library reader shows
//   COALESCE(design #>> '{metainfo,title}', design ->> 'title')
//   (controllers/designs.js, controllers/cases.js, helpers/case-usage.js), so
//   the converted design keeps the title teachers see. `description` comes
//   from the root, else from `metainfo`. `metainfo` and every field that is
//   not content are dropped.
// - Values the v2 shape forbids are repaired. Every repair, default and
//   dropped content is recorded as a warning (upgrade-warnings.js). The
//   result is not required to be complete (decision B): empty texts stay
//   empty.
import { randomUUID } from "node:crypto";

import { ROW_DERIVED_DESIGN_FIELDS } from "../../helpers/design-document.js";
import { convertPhase } from "./convert-phase.js";
import {
    DESIGN_V2_SCHEMA_VERSION,
    V1_RANKING,
    V1_SEMANTIC_DIFFERENTIAL,
} from "./design-v2-contract.js";
import { isAbsent, isPlainObject, warnUnknownFields } from "./field-readers.js";
import { UPGRADE_WARNING_CODES as CODES, createWarningLog } from "./upgrade-warnings.js";

export { UPGRADE_WARNING_CODES } from "./upgrade-warnings.js";

export const UNSUPPORTED_SCHEMA_VERSION_CODE = "unsupported-schema-version";

const ROOT_FIELDS = ["title", "description", "metainfo", "type", "roles", "phases"];
// Not content: the editor's validity flag and the fields that come from the
// designs row (helpers/design-document.js).
const SILENT_ROOT_FIELDS = ["valid", "public", "locked", "userOwned", ...ROW_DERIVED_DESIGN_FIELDS];

// TODO(#1323): default to `newKey` from ethicapp/common/modules/item-keys.js
// once the item type registry merges. Same format: a UUID v4.
const defaultNewKey = () => randomUUID();

// TODO(#1322, #1323): default to validating against
// canonical-schemas/design/ethicapp-design-v2.schema.json and each item with
// `validateItemDefinition` (shape errors only) from
// ethicapp/backend/services/item-types/, once both merge. Until then callers
// that need validation inject it.
const defaultValidate = () => [];

function nonEmptyString(value) {
    return typeof value === "string" && value !== "" ? value : null;
}

function rootTitle(document, metainfo, log) {
    const own = typeof document.title === "string" ? document.title : null;
    const fromMetainfo = typeof metainfo.title === "string" ? metainfo.title : null;
    if (!isAbsent(document, "title") && own === null) {
        log.add(CODES.FIELD_DROPPED, ["title"], { value: document.title });
    }
    if (nonEmptyString(own) && nonEmptyString(fromMetainfo) && own !== fromMetainfo) {
        log.add(CODES.TITLE_CONFLICT, ["title"], { value: own, kept: fromMetainfo });
    }
    const title = nonEmptyString(fromMetainfo) ?? own ?? fromMetainfo;
    if (title === null) {
        log.add(CODES.FIELD_DEFAULTED, ["title"], { value: "" });
        return "";
    }
    return title;
}

function rootDescription(document, metainfo, log) {
    if (typeof document.description === "string") {
        return document.description;
    }
    if (!isAbsent(document, "description")) {
        log.add(CODES.FIELD_DROPPED, ["description"], { value: document.description });
    }
    return typeof metainfo.description === "string" ? metainfo.description : undefined;
}

function designTypeOf(document, log) {
    const type = document.type;
    if (type !== V1_SEMANTIC_DIFFERENTIAL && type !== V1_RANKING) {
        log.add(CODES.DESIGN_TYPE_UNKNOWN, ["type"], { value: type });
    }
    return type;
}

function inputPhases(document, log) {
    if (Array.isArray(document.phases)) {
        return document.phases;
    }
    if (isAbsent(document, "phases")) {
        log.add(CODES.FIELD_DEFAULTED, ["phases"], { value: [] });
    } else {
        log.add(CODES.FIELD_REPAIRED, ["phases"], { value: document.phases, replacement: [] });
    }
    return [];
}

/**
 * @typedef {{ code: string, path: string, detail: object }} UpgradeWarning
 */

/**
 * @param {object} document A design document as stored in `designs.design`.
 * @param {{
 *     newKey?: () => string,
 *     validate?: (document: object) => Array<object>,
 * }} [options]
 *   - `newKey` generates each phase and item key (default: a random UUID v4).
 *     A counter-based generator makes the output fully deterministic.
 *   - `validate` returns the errors of a v2 document, empty when it is valid
 *     in shape (default: none yet; see the TODO above).
 * @returns {{ document: object|null, warnings: UpgradeWarning[], errors: Array<object> }}
 *   A v2 input (`schemaVersion: "ethicapp-design/v2"`) is returned as is:
 *   `document` is the same object, not a copy, with no warnings, and the
 *   errors of `validate`. An input with any other `schemaVersion` is not
 *   converted: `document` is null and the one error has the code
 *   UNSUPPORTED_SCHEMA_VERSION_CODE.
 * @throws {TypeError} When `document` is not an object.
 */
export function upgradeDesignV1ToV2(document, options = {}) {
    const { newKey = defaultNewKey, validate = defaultValidate } = options;
    if (!isPlainObject(document)) {
        throw new TypeError("upgradeDesignV1ToV2 expects a design document object");
    }
    if (document.schemaVersion === DESIGN_V2_SCHEMA_VERSION) {
        return { document, warnings: [], errors: validate(document) };
    }
    if (!isAbsent(document, "schemaVersion")) {
        return {
            document: null,
            warnings: [],
            errors:   [{
                code:   UNSUPPORTED_SCHEMA_VERSION_CODE,
                path:   "/schemaVersion",
                detail: { value: structuredClone(document.schemaVersion) },
            }],
        };
    }

    const log = createWarningLog();
    warnUnknownFields(document, ROOT_FIELDS, SILENT_ROOT_FIELDS, [], log);
    const metainfo = isPlainObject(document.metainfo) ? document.metainfo : {};
    const title = rootTitle(document, metainfo, log);
    const description = rootDescription(document, metainfo, log);
    const designType = designTypeOf(document, log);
    const rootRoles = Array.isArray(document.roles) ? document.roles : [];

    const phases = inputPhases(document, log);
    const phaseKeys = phases.map((phase, index) => {
        if (isPlainObject(phase)) {
            return newKey();
        }
        log.add(CODES.PHASE_DROPPED, ["phases", index], { value: phase });
        return null;
    });

    let usedRootRoles = false;
    const converted = [];
    phases.forEach((phase, index) => {
        if (phaseKeys[index] === null) {
            return;
        }
        const result = convertPhase(phase, index, {
            key: phaseKeys[index],
            phaseKeys,
            designType,
            rootRoles,
            newKey,
            log,
        });
        usedRootRoles ||= result.usedRootRoles;
        converted.push(result.phase);
    });

    const rootRolesHandled = usedRootRoles || isAbsent(document, "roles")
        || (Array.isArray(document.roles) && document.roles.length === 0);
    if (!rootRolesHandled) {
        log.add(CODES.FIELD_DROPPED, ["roles"], { value: document.roles });
    }

    const upgraded = { schemaVersion: DESIGN_V2_SCHEMA_VERSION, title };
    if (description !== undefined) {
        upgraded.description = description;
    }
    upgraded.phases = converted;

    return { document: upgraded, warnings: log.warnings, errors: validate(upgraded) };
}
