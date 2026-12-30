// Where a problem of the design lives in the editor (#1559, epic #1505): a
// target id names a field by the keys of its phase or question, so it stays
// right when phases and questions move. Plain functions, no React.
//
//     design/title                       the design's title ("Datos del diseño")
//     design/phases                      "Agregar fase" (no phases)
//     phase/<phaseKey>/<field...>        a phase's field, as the document names it
//     item/<itemKey>/<field...>          a question's field, as the document names it
//
// Fields are the segments of the server's JSON Pointer after the phase or the
// question (`instructions`, `grouping_algorithm`, `definition/l_pole`), so a
// completeness error maps to its field without a table; the editor's own
// checks use the same names (designProblems.js). A target's parent drops its
// last segment, down to `phase/<key>`, `item/<key>` or `design`.

const ROOTS = Object.freeze({ DESIGN: 'design', PHASE: 'phase', ITEM: 'item' });

/**
 * Where the field of a target is shown, which says what "Ir" selects and
 * whether it opens the inspector:
 * - `design-data`: "Datos del diseño", in the phase area;
 * - `outline`: the outline (or the phase pills below 1200 px);
 * - `phase-area`: the selected phase, in the phase area;
 * - `phase-inspector`: the inspector's "Fase" tab;
 * - `item-card`: the open question card, in the phase area;
 * - `item-inspector`: the inspector's "Pregunta" tab.
 */
export const TARGET_PLACES = Object.freeze({
  DESIGN_DATA: 'design-data',
  OUTLINE: 'outline',
  PHASE_AREA: 'phase-area',
  PHASE_INSPECTOR: 'phase-inspector',
  ITEM_CARD: 'item-card',
  ITEM_INSPECTOR: 'item-inspector'
});

// A phase's fields shown in the phase area; every other field of a phase is
// a setting, in the inspector.
const PHASE_AREA_FIELDS = new Set(['instructions', 'items']);

// A question's definition fields shown in the inspector ("What goes in the
// card and what goes in the inspector" of docs/design/design-editor/); the
// others, and the question's type, are in the card.
const ITEM_INSPECTOR_FIELDS = new Set([
  'points',
  'just_required',
  'justification_minimum_length_required',
  'min_just_length'
]);

function joined(root, key, field) {
  const segments = [root];
  if (key !== undefined && key !== null) {
    segments.push(key);
  }
  if (Array.isArray(field)) {
    segments.push(...field);
  } else if (field !== undefined && field !== null && field !== '') {
    segments.push(field);
  }
  return segments.join('/');
}

/** A design-level field: `designTarget('title')`. */
export function designTarget(field) {
  return joined(ROOTS.DESIGN, null, field);
}

/** A phase, or one of its fields: `phaseTarget(key, 'instructions')`. */
export function phaseTarget(phaseKey, field) {
  return joined(ROOTS.PHASE, phaseKey, field);
}

/** A question, or one of its fields: `itemTarget(key, 'definition/l_pole')`. */
export function itemTarget(itemKey, field) {
  return joined(ROOTS.ITEM, itemKey, field);
}

/**
 * The parts of a target id: `{ root, key, field }`, `key` null for the
 * design and `field` the segments after the key joined by "/" ('' for none).
 * @param {string} targetId
 */
export function parseTarget(targetId) {
  const segments = String(targetId ?? '').split('/');
  const [root] = segments;
  if (root === ROOTS.DESIGN) {
    return { root, key: null, field: segments.slice(1).join('/') };
  }
  return { root, key: segments[1] ?? null, field: segments.slice(2).join('/') };
}

/**
 * The target that holds this one (`phase/k/a/b` → `phase/k/a`), or null for
 * `phase/<key>`, `item/<key>` and `design`.
 * @param {string} targetId
 * @returns {string|null}
 */
export function parentTarget(targetId) {
  const { root, key, field } = parseTarget(targetId);
  if (field === '') {
    return null;
  }
  const segments = field.split('/');
  segments.pop();
  return root === ROOTS.DESIGN ? designTarget(segments) : joined(root, key, segments);
}

/**
 * Where the target's field is shown (TARGET_PLACES).
 * @param {string} targetId
 */
export function targetPlace(targetId) {
  const { root, field } = parseTarget(targetId);
  const [first, second] = field.split('/');
  if (root === ROOTS.DESIGN) {
    return first === 'phases' ? TARGET_PLACES.OUTLINE : TARGET_PLACES.DESIGN_DATA;
  }
  if (root === ROOTS.PHASE) {
    return field === '' || PHASE_AREA_FIELDS.has(first) ? TARGET_PLACES.PHASE_AREA : TARGET_PLACES.PHASE_INSPECTOR;
  }
  return first === 'definition' && ITEM_INSPECTOR_FIELDS.has(second)
    ? TARGET_PLACES.ITEM_INSPECTOR
    : TARGET_PLACES.ITEM_CARD;
}

/** Whether the target's field is in the inspector. */
export function isInspectorPlace(place) {
  return place === TARGET_PLACES.PHASE_INSPECTOR || place === TARGET_PLACES.ITEM_INSPECTOR;
}
