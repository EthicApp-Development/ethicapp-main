// The problems of the design being edited (#1559, frame F of
// docs/design/design-editor/): the server's completeness errors, as the
// last save stored them (PATCH /designs/:id answers them, GET /designs/:id
// at load), and the editor's own checks. Plain functions, no React.
//
// - Completeness errors (`{ code, path, phaseKey?, itemKey? }`,
//   backend/helpers/design-validation.js) are placed on the document as it
//   is now and worded by the AngularJS helper design-error-view.js, with
//   today's translation keys. An error about a phase or a question that is
//   gone is dropped.
// - Typing problems (`state.typingProblems`): fields holding a value the
//   server would refuse, which hold saving (src/designs/README.md, "Typing
//   problems"). Their source ids name the phase or question first:
//   `${phaseKey}:groupSize`, `${phaseKey}:duration`,
//   `${phaseKey}:service:${serviceId}`, `${itemKey}:${definitionField}`.
// - The `preserve` check (../preserveGrouping.js), which marks a phase at
//   once after the move or delete that caused it.
//
// The same message at the same field counts once, so the `preserve` check
// and the server's `preserve-without-earlier-team-phase` are one problem.
import { designErrorView } from '@ethicapp/teacher-helpers/design-error-view.js';
import { findItem, findPhase } from '../../model/index.js';
import { phasesPreservingWithoutTeamPhase } from '../preserveGrouping.js';
import { designTarget, itemTarget, phaseTarget } from './problemTargets.js';

/** Where a problem comes from. */
export const PROBLEM_SOURCES = Object.freeze({
  // A completeness error the server stored with the last save.
  SERVER: 'server',
  // A field holding a value the server would refuse.
  TYPING: 'typing',
  // The editor's own `preserve` check.
  PRESERVE: 'preserve'
});

const PRESERVE_MESSAGE_KEY = 'error_no_previous_grouping';

// The field a code points at when it is not the error's own path: a
// minimum length set without a justification is fixed by requiring one.
const TARGET_FIELD_BY_CODE = Object.freeze({
  'minimum-length-without-justification': 'definition/just_required'
});

// A phase's typing problem ids, after `${phaseKey}:`, and the field each
// one names.
const PHASE_TYPING_FIELDS = Object.freeze({
  groupSize: 'stdntAmount',
  duration: 'durationMinutes'
});
const SERVICE_TYPING_PREFIX = 'service:';

const NO_PROBLEMS = Object.freeze([]);

function isIndex(segment) {
  return /^(?:0|[1-9][0-9]*)$/u.test(segment ?? '');
}

// The segments of the error's path after its phase or question, joined by
// "/" ('' for none). Paths hold no escaped segments there.
function fieldOfPath(path, { phase, item }) {
  const segments = typeof path === 'string' && path.startsWith('/') ? path.slice(1).split('/') : [];
  if (segments[0] !== 'phases' || !isIndex(segments[1])) {
    return segments.join('/');
  }
  if (item && segments[2] === 'items' && isIndex(segments[3])) {
    return segments.slice(4).join('/');
  }
  return phase ? segments.slice(2).join('/') : segments.join('/');
}

function entry(fields) {
  return Object.freeze({
    phaseKey: null,
    phaseNumber: null,
    itemKey: null,
    itemNumber: null,
    params: {},
    code: null,
    ...fields
  });
}

// One completeness error placed on the document, or null when dropped.
function serverEntry(error, index, document) {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const view = designErrorView([error], document);
  const [placed] = view.list;
  if (!placed) {
    return null;
  }
  const [itemKey = null] = Object.keys(view.byItemKey);
  const [phaseKey = null] = Object.keys(view.byPhaseKey);
  const located = itemKey ? findItem(document, itemKey) : null;
  const ownPhaseKey = located ? located.phase.key : phaseKey;
  const field = TARGET_FIELD_BY_CODE[error.code]
    ?? fieldOfPath(error.path, { phase: Boolean(ownPhaseKey), item: Boolean(itemKey) });
  let targetId = designTarget(field);
  if (itemKey) {
    targetId = itemTarget(itemKey, field);
  } else if (ownPhaseKey) {
    targetId = phaseTarget(ownPhaseKey, field);
  }
  return entry({
    id: `${PROBLEM_SOURCES.SERVER}:${index}`,
    source: PROBLEM_SOURCES.SERVER,
    code: error.code ?? null,
    messageKey: placed.key,
    params: placed.params ?? {},
    phaseKey: ownPhaseKey,
    phaseNumber: placed.phaseNumber,
    itemKey,
    itemNumber: placed.itemNumber,
    targetId
  });
}

// The field a phase's typing problem names, after `${phaseKey}:`.
function phaseTypingField(rest) {
  if (rest.startsWith(SERVICE_TYPING_PREFIX)) {
    return `externalServices/configurations/${rest.slice(SERVICE_TYPING_PREFIX.length)}`;
  }
  return PHASE_TYPING_FIELDS[rest] ?? rest;
}

// One typing problem placed on its phase or question. A source id that
// names neither belongs to the design, with no field to go to.
function typingEntry(sourceId, problem, document) {
  if (!problem?.messageKey) {
    return null;
  }
  const separator = sourceId.indexOf(':');
  const key = separator < 0 ? sourceId : sourceId.slice(0, separator);
  const rest = separator < 0 ? '' : sourceId.slice(separator + 1);
  const base = {
    id: `${PROBLEM_SOURCES.TYPING}:${sourceId}`,
    source: PROBLEM_SOURCES.TYPING,
    messageKey: problem.messageKey,
    params: problem.params ?? {}
  };
  const item = findItem(document, key);
  if (item) {
    return entry({
      ...base,
      phaseKey: item.phase.key,
      phaseNumber: item.phaseNumber,
      itemKey: key,
      itemNumber: item.itemNumber,
      targetId: itemTarget(key, rest === '' ? '' : `definition/${rest}`)
    });
  }
  const phase = findPhase(document, key);
  if (phase) {
    return entry({
      ...base,
      phaseKey: key,
      phaseNumber: phase.phaseNumber,
      targetId: phaseTarget(key, phaseTypingField(rest))
    });
  }
  return entry({ ...base, targetId: null });
}

function preserveEntries(document) {
  return phasesPreservingWithoutTeamPhase(document).map(({ phaseKey, phaseNumber }) => entry({
    id: `${PROBLEM_SOURCES.PRESERVE}:${phaseKey}`,
    source: PROBLEM_SOURCES.PRESERVE,
    code: 'preserve-without-earlier-team-phase',
    messageKey: PRESERVE_MESSAGE_KEY,
    phaseKey,
    phaseNumber,
    targetId: phaseTarget(phaseKey, 'grouping_algorithm')
  }));
}

function byOrder(left, right) {
  return (left.phaseNumber ?? 0) - (right.phaseNumber ?? 0)
    || (left.itemNumber ?? 0) - (right.itemNumber ?? 0);
}

function grouped(map, key, value) {
  if (key) {
    (map[key] ??= []).push(value);
  }
}

/**
 * The design's problems.
 * @param {{ document: object, completenessErrors?: Array<object>|null,
 *     typingProblems?: Object<string, { messageKey: string, params?: object }> }} input
 * @returns {{
 *   count: number,
 *   entries: Array<object>,
 *   groups: Array<{ phaseKey: string|null, phaseNumber: number|null, entries: Array<object> }>,
 *   byPhaseKey: Object<string, Array<object>>,
 *   byItemKey: Object<string, Array<object>>,
 *   byTargetId: Object<string, Array<object>>
 * }} Each entry is `{ id, source, code, messageKey, params, phaseKey,
 *   phaseNumber, itemKey, itemNumber, targetId }`, in the document's order:
 *   the design's first, then by phase and question, each source in the
 *   order above. `byPhaseKey` holds a phase's own problems and its
 *   questions'; `groups` has one group for the design (`phaseKey` null),
 *   then one per phase with problems.
 */
export function designProblems({ document, completenessErrors = null, typingProblems = {} }) {
  const candidates = [
    ...(Array.isArray(completenessErrors) ? completenessErrors : [])
      .map((error, index) => serverEntry(error, index, document)),
    ...Object.entries(typingProblems ?? {}).map(([sourceId, problem]) => typingEntry(sourceId, problem, document)),
    ...preserveEntries(document)
  ].filter(Boolean);

  const seen = new Set();
  const entries = candidates
    .filter((candidate) => {
      if (!candidate.targetId) {
        return true;
      }
      const signature = `${candidate.targetId}|${candidate.messageKey}|${JSON.stringify(candidate.params)}`;
      if (seen.has(signature)) {
        return false;
      }
      seen.add(signature);
      return true;
    })
    // A stable sort keeps each phase's sources in order.
    .sort(byOrder);

  const byPhaseKey = {};
  const byItemKey = {};
  const byTargetId = {};
  const groups = [];
  for (const problem of entries) {
    grouped(byPhaseKey, problem.phaseKey, problem);
    grouped(byItemKey, problem.itemKey, problem);
    grouped(byTargetId, problem.targetId, problem);
    const last = groups.at(-1);
    if (last && last.phaseKey === problem.phaseKey) {
      last.entries.push(problem);
    } else {
      groups.push({ phaseKey: problem.phaseKey, phaseNumber: problem.phaseNumber, entries: [problem] });
    }
  }
  return { count: entries.length, entries, groups, byPhaseKey, byItemKey, byTargetId };
}

/** A phase's problems and its questions', or an empty list (always the same one). */
export function phaseProblemsOf(problems, phaseKey) {
  return problems?.byPhaseKey?.[phaseKey] ?? NO_PROBLEMS;
}

/** A question's problems, or an empty list (always the same one). */
export function itemProblemsOf(problems, itemKey) {
  return problems?.byItemKey?.[itemKey] ?? NO_PROBLEMS;
}

/**
 * The server's problems at a field, to show next to it, or an empty list
 * (always the same one). The editor's own checks are not listed: their
 * fields show them already.
 * @param {object} problems - From designProblems.
 * @param {string} targetId
 */
export function serverProblemsAt(problems, targetId) {
  const atTarget = problems?.byTargetId?.[targetId];
  if (!atTarget) {
    return NO_PROBLEMS;
  }
  const server = atTarget.filter((problem) => problem.source === PROBLEM_SOURCES.SERVER);
  return server.length === 0 ? NO_PROBLEMS : server;
}

/**
 * The server's problems at a question, at any of its fields, or an empty
 * list (always the same one): for a question the editor shows read-only.
 */
export function serverProblemsOfItem(problems, itemKey) {
  const server = itemProblemsOf(problems, itemKey).filter((problem) => problem.source === PROBLEM_SOURCES.SERVER);
  return server.length === 0 ? NO_PROBLEMS : server;
}
