// What the design viewer's summary shows (#1554, epic #1505): a port of the
// AngularJS `design-item` component in the design view, with the design's
// status and the one action the library offers for it. Plain functions over
// a design of GET /designs (`{ design, id, caseId, tags, visibility,
// archived, inUse, complete, available, userOwned, associatedCase, ... }`),
// with the AngularJS helpers for the status, its label and the action.
import {
  activityCountsByDesign,
  deriveDesignStatus,
  DESIGN_STATUS_UNAVAILABLE
} from '@ethicapp/teacher-helpers/design-status.js';
import {
  primaryRowAction,
  ROW_ACTION_VIEW,
  statusLabel
} from '@ethicapp/teacher-helpers/designs-table.js';
import {
  isListedDesignAvailable,
  isListedDesignValid,
  listedDesignPhases,
  listedDesignTitle
} from '@ethicapp/teacher-helpers/listed-design.js';
import { plannedDesignDurationText } from '@ethicapp/teacher-helpers/phase-duration.js';

/** The design id of the route's `:id`, or null when it is not one. */
export function designIdOf(param) {
  const text = String(param ?? '');
  const id = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** The design with `designId` among those of GET /designs, or null. */
export function findListedDesign(designs, designId) {
  return (Array.isArray(designs) ? designs : [])
    .find((design) => Number(design?.id) === Number(designId)) ?? null;
}

// A text the server may fill with "unknown" placeholders, as the AngularJS
// card reads it: "" for none.
function knownText(value) {
  if (value === undefined || value === null) {
    return '';
  }
  const text = String(value).trim();
  const tokens = text.split(/[,\s]+/).filter(Boolean);
  return tokens.every((token) => token.toLowerCase() === 'unknown') ? '' : text;
}

/** A case's title, with its author's name when it has one. */
export function caseLabel(caseItem) {
  if (!caseItem) {
    return '';
  }
  const author = [caseItem.authorFirstname, caseItem.authorLastname]
    .map((part) => knownText(part))
    .filter(Boolean)
    .join(' ');
  return author ? `${caseItem.title} (${author})` : String(caseItem.title ?? '');
}

/** A language's name for the summary: its own name, else its code. */
export function languageLabel(languageCode, languages) {
  const language = (Array.isArray(languages) ? languages : [])
    .find((candidate) => candidate?.code === languageCode);
  return language?.native_name || language?.name || languageCode || '';
}

/** A date as the summary shows it, in the page's language; "" for none. */
export function formatDate(value, locale) {
  if (!value) {
    return '';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return new Intl.DateTimeFormat(String(locale ?? 'en_US').replace('_', '-'), { dateStyle: 'medium' })
    .format(date);
}

function authorOf(design) {
  if (design?.userOwned === true) {
    return null;
  }
  const name = knownText(design?.authorName);
  const email = name ? knownText(design?.authorEmail) : '';
  return { name, email };
}

function originalOf(design) {
  const id = design?.originalDesignId ?? null;
  const title = design?.sourceDesignTitle ?? null;
  const author = design?.sourceDesignAuthor ?? null;
  if (!id && !title && !author) {
    return null;
  }
  return { id, title, author };
}

function tagsOf(design) {
  return (Array.isArray(design?.tags) ? design.tags : [])
    .filter((tag) => tag && typeof tag === 'object')
    .map((tag) => ({ id: tag.id, label: tag.label, title: tag.categoryLabel || tag.categoryCode || '' }));
}

/**
 * What the owner can do from the viewer: "Launch activity" for a complete,
 * available design that is not archived, and the action the library offers
 * for its state (designs-table.js primaryRowAction): "Edit", "Fix" (a
 * design with errors) or "Restore" (an archived one). "View", the
 * library's action for a design that is not available, is this page, so it
 * is left out. Another teacher's design offers none.
 * @returns {{ launch: boolean, primary: { id: string, key: string, icon: string }|null }}
 */
export function viewerActions(design, statusInfo) {
  if (design?.userOwned !== true) {
    return { launch: false, primary: null };
  }
  const archived = design.archived === true;
  const primary = primaryRowAction(statusInfo, { archived });
  return {
    launch: !archived && isListedDesignAvailable(design) && isListedDesignValid(design),
    primary: primary.id === ROW_ACTION_VIEW ? null : primary
  };
}

/**
 * The summary of a design of GET /designs:
 *
 *     { id, title, own, archived, available, valid, inUse, status,
 *       statusLabel, author, caseInfo, languageCode, tags, licenseCode,
 *       visibilityKey, createdAt, phaseCount, plannedDuration, original,
 *       actions }
 *
 * `status` and `statusLabel` are design-status.js's deriveDesignStatus and
 * designs-table.js's statusLabel; `author` is null for the teacher's own
 * design, else `{ name, email }`; `caseInfo` `{ id, label }` or null;
 * `plannedDuration` `{ key, values }` or null; `original` `{ id, title,
 * author }` for a copy, else null; `actions` as viewerActions().
 *
 * @param {object} design - A design of GET /designs.
 * @param {{ activities?: object[], associatedCase?: object|null }} [context]
 *     The teacher's activities (GET /activities), for "In use · n
 *     activities", and the design's case when read on its own.
 */
export function designSummary(design, { activities = [], associatedCase = null } = {}) {
  const status = deriveDesignStatus(design, activityCountsByDesign(activities));
  const caseItem = associatedCase || design?.associatedCase || null;
  const phases = listedDesignPhases(design);

  return {
    id: design?.id ?? null,
    title: listedDesignTitle(design),
    own: design?.userOwned === true,
    archived: design?.archived === true,
    available: status.status !== DESIGN_STATUS_UNAVAILABLE,
    valid: isListedDesignValid(design),
    inUse: status.inUse,
    status,
    statusLabel: statusLabel(status),
    author: authorOf(design),
    caseInfo: caseItem?.id ? { id: caseItem.id, label: caseLabel(caseItem) } : null,
    languageCode: design?.languageCode ?? null,
    tags: tagsOf(design),
    licenseCode: design?.licenseCode ?? '',
    visibilityKey: design?.visibility === 'public' ? 'visibility_public' : 'visibility_private',
    createdAt: design?.createdAt ?? null,
    phaseCount: phases.length,
    plannedDuration: plannedDesignDurationText(phases),
    original: originalOf(design),
    actions: viewerActions(design, status)
  };
}
