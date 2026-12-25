import express from "express";
import * as config from "../config/database.config.js";
import { execSQL, param } from "../db/rest-pg-2.js";
import { requireRole } from "../helpers/auth-helper.js";
import { describeError } from "../helpers/log-safety.js";
import externalServicesRegistry, { SERVICE_SCOPES } from "../services/external-services.service.js";
import { callbackAuthMiddleware } from "../middleware/external-services-callback-auth.middleware.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const router = express.Router();

export async function processCallback({ serviceId, eventType, correlationId, eventId, payload, rawBody, auth, registry }) {
    if (!serviceId) {
        return {
            status: 400,
            body:   { status: "err", error: "Missing required field: serviceId." },
        };
    }

    if (eventId !== null && eventId !== undefined && !UUID_PATTERN.test(eventId)) {
        return {
            status: 400,
            body:   { status: "err", error: "eventId must be a valid UUID when provided." },
        };
    }

    await registry.initialize();

    try {
        registry.authorizeCallbackCaller(serviceId, auth);
    } catch (error) {
        return {
            status: error.statusCode || 403,
            body:   { status: "err", error: error.message },
        };
    }

    try {
        const { resultRecord, outcomes } = await registry.dispatchServiceHook(
            "callback-received",
            serviceId,
            {
                serviceId,
                eventType,
                correlationId,
                eventId:        eventId ?? null,
                requestPayload: payload,
                rawBody,
                auth,
            }
        );

        const correlationStatus = resultRecord?.job_id ? "matched" : "unknown";
        const isDuplicate       = resultRecord?.is_duplicate ?? false;

        return {
            status: 202,
            body:   {
                status: "accepted",
                result: {
                    serviceId,
                    eventType,
                    correlationId,
                    eventId:     eventId ?? null,
                    correlationStatus,
                    resultId:    resultRecord?.id ?? null,
                    isDuplicate,
                    dispatched:  outcomes.length,
                },
            },
        };
    } catch (error) {
        if (error.statusCode) {
            return {
                status: error.statusCode,
                body:   { status: "err", error: error.message },
            };
        }

        console.error("[external-services] Error dispatching callback-received hook.",
            describeError(error));
        return {
            status: 500,
            body:   { status: "err", error: "Internal server error." },
        };
    }
}

// Canonical locale rule (AGENTS.md): Spanish only when the locale is Spanish.
function normalizeLocale(value) {
    return /^es(?:[-_]|$)/iu.test(String(value || "").trim()) ? "es_CL" : "en_US";
}

function hasText(value) {
    return typeof value === "string" && value.trim().length > 0;
}

// The language for descriptor text: the `locale` the teacher UI sends with the
// language it is showing (#745); without it, the teacher's stored
// `preferred_locale`, or else the first language of Accept-Language (#728).
export function resolveTeacherLocale({ requestedLocale, preferredLocale, acceptedLanguages = [] }) {
    if (hasText(requestedLocale)) {
        return normalizeLocale(requestedLocale);
    }
    if (hasText(preferredLocale)) {
        return normalizeLocale(preferredLocale);
    }

    return normalizeLocale(acceptedLanguages.find(language => language !== "*"));
}

// What the listing tells the design editor about a service's capability
// descriptor: its id, whether it can be fetched now, and its name and LLM use.
function summarizeDescriptor(service, configuration) {
    if (!service.descriptor) {
        return null;
    }

    const available = configuration?.available === true;
    return {
        serviceId: service.descriptor.serviceId,
        available,
        name:      available ? configuration.name : null,
        usesLlm:   available ? configuration.usesLlm : null,
    };
}

// Only usable services are listed (#686, #812, #815): those the current AI
// service policy version allows while an AI Additions connection is stored,
// plus the development adapters when they are registered (the registry's
// policy gate). The others are not offered to teachers. With `scope` (one
// value or several), the list is narrowed to the services that declare at least
// one of those scopes. Each service carries the
// UI translations its adapter provides, or null, and a summary of its capability
// descriptor in `locale` (#728), or null when it declares none.
export async function listExternalServices({ scope, registry, locale = "en_US" }) {
    const scopes = scope === undefined ? [] : [scope].flat();

    if (scopes.some(value => !SERVICE_SCOPES.includes(value))) {
        return {
            status: 400,
            body:   { status: "err", error: `scope must be one of: ${SERVICE_SCOPES.join(", ")}.` },
        };
    }

    await registry.initialize();
    // One read of the current version for the listing and its descriptors.
    const policyVersion = await registry.getCurrentPolicyVersion();
    const services = (await registry.listUsableServices({ policyVersion }))
        .filter(service => scopes.length === 0
            || service.scopes.some(serviceScope => scopes.includes(serviceScope)));

    const result = await Promise.all(services.map(async (service) => {
        const [translations, configuration] = await Promise.all([
            registry.getServiceUiTranslations(service.id),
            service.descriptor
                ? registry.getServiceInstanceConfiguration(service.id, locale, { policyVersion })
                : null,
        ]);

        return {
            ...service,
            usable:     true,
            ui:         { ...service.ui, translations },
            descriptor: summarizeDescriptor(service, configuration),
        };
    }));

    return {
        status: 200,
        body:   { status: "ok", result },
    };
}

// The ids of every service this installation registers (#1458), usable or
// not: the catalog's production adapters, and the development ones when they
// are registered. The design editor and the launch wizard tell an id that no
// adapter registers, which a teacher may remove from a design, from one that
// is only not usable now (policy, AI Additions connection), which the design
// keeps. The listing above stays limited to usable services.
export async function listRegisteredServiceIds({ registry }) {
    await registry.initialize();
    return {
        status: 200,
        body:   { status: "ok", result: registry.listServices().map(service => service.id) },
    };
}

// The instance configuration a service's capability descriptor advertises, for
// the design editor (#728). 404 for unknown or unusable services (under the
// current AI service policy version, #815) and services without a descriptor;
// `available: false` when the descriptor cannot be fetched. The service's runtime configuration and its routes stay internal.
export async function getExternalServiceInstanceConfiguration({
    serviceId,
    registry,
    locale = "en_US",
}) {
    await registry.initialize();
    const configuration = await registry.getServiceInstanceConfiguration(serviceId, locale);

    if (!configuration) {
        return {
            status: 404,
            body:   {
                status: "err",
                error:  "Unknown external service or no instance configuration.",
            },
        };
    }

    const result = configuration.available
        ? {
            serviceId,
            available: true,
            stale:     configuration.stale === true,
            name:      configuration.name,
            usesLlm:   configuration.usesLlm,
            locale:    normalizeLocale(configuration.locale),
            fields:    configuration.fields,
        }
        : { serviceId, available: false, reason: configuration.reason };

    return {
        status: 200,
        body:   { status: "ok", result },
    };
}

async function loadPreferredLocale(userId) {
    try {
        const rows = await execSQL({
            dbcon:     config.dbconnString,
            sql:       "SELECT preferred_locale FROM users WHERE id = $1 LIMIT 1",
            sqlParams: [param("plain", userId)],
        });
        return rows[0]?.preferred_locale ?? null;
    } catch (error) {
        console.warn("[external-services] Could not read the teacher's preferred locale.", error);
        return null;
    }
}

async function teacherLocale(req) {
    const requestedLocale = typeof req.query.locale === "string" ? req.query.locale : null;
    if (hasText(requestedLocale)) {
        return resolveTeacherLocale({ requestedLocale });
    }

    return resolveTeacherLocale({
        preferredLocale:   await loadPreferredLocale(req.session.uid),
        acceptedLanguages: req.acceptsLanguages(),
    });
}

router.post("/external-services/callbacks", callbackAuthMiddleware, async (req, res) => {
    const serviceId     = typeof req.body?.serviceId === "string" ? req.body.serviceId.trim() : "";
    const eventType     = typeof req.body?.eventType === "string" ? req.body.eventType.trim() : "result";
    const correlationId = req.body?.correlationId ?? null;
    const eventId       = typeof req.body?.eventId === "string" ? req.body.eventId.trim() || null : null;
    const payload       = req.body?.payload ?? null;

    const { status, body } = await processCallback({
        serviceId,
        eventType,
        correlationId,
        eventId,
        payload,
        rawBody:  req.body,
        auth:     req.externalServiceAuth,
        registry: externalServicesRegistry,
    });

    return res.status(status).json(body);
});

router.get("/external-services", async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    const { status, body } = await listExternalServices({
        scope:    req.query.scope,
        registry: externalServicesRegistry,
        locale:   await teacherLocale(req),
    });

    return res.status(status).json(body);
});

router.get("/external-services/registered-ids", async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    const { status, body } = await listRegisteredServiceIds({ registry: externalServicesRegistry });
    return res.status(status).json(body);
});

router.get("/external-services/:id/instance-configuration", async (req, res) => {
    if (!requireRole(req, res, "P")) {
        return;
    }

    const { status, body } = await getExternalServiceInstanceConfiguration({
        serviceId: req.params.id,
        registry:  externalServicesRegistry,
        locale:    await teacherLocale(req),
    });

    return res.status(status).json(body);
});

export default router;
