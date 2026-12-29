// Designs for the model's tests (#1552), and the key rules every document
// the model answers must keep (canonical-schemas/design/README.md, "Keys and
// references"; the reference implementation is keyReferenceErrors in
// canonical-schemas/design/__tests__/).
import { newDesignDocument, newPhase } from '@ethicapp/common/design-templates/design-v2.template.js';
import { newSemanticDifferentialItem } from '@ethicapp/common/design-templates/sd.template.js';
import { newKey } from '@ethicapp/common/item-keys.js';

export function sdItem(text) {
  return newSemanticDifferentialItem({ q_text: text });
}

export function rankableItem(text) {
  return {
    key: newKey(),
    type: 'rankable-list',
    definitionSchema: 'rankable-list/v1',
    definition: {
      q_text: text,
      elements: [
        { key: newKey(), name: 'A', just_required: false, justify_order: false, min_just_length: 0 },
        { key: newKey(), name: 'B', just_required: false, justify_order: false, min_just_length: 0 }
      ]
    }
  };
}

/**
 * Three phases:
 * - P1: Q1, Q2 (semantic differential);
 * - P2: Q3 (semantic differential), R1 (rankable list); shows P1; its
 *   agents receive Q3 only;
 * - P3: Q4 (semantic differential); shows P1 and P2; its agents receive
 *   every item.
 * The design is frozen deeply, so an operation that writes into it throws.
 */
export function sampleDesign() {
  const q1 = sdItem('Should Ana report her colleague?');
  const q2 = sdItem('How serious is the mistake?');
  const q3 = sdItem('Did your view change?');
  const r1 = rankableItem('Order the people by responsibility.');
  const q4 = sdItem('What would you do now?');
  const p1 = newPhase({ items: [q1, q2] });
  const p2 = newPhase({ items: [q3, r1] });
  p2.mode = 'team';
  p2.grouping_algorithm = 'random';
  p2.prevPhasesResponse = [p1.key];
  p2.externalServices = {
    enabledServiceIds: ['polyadic'],
    configurations: { polyadic: { mode: 'contentCoverage' } },
    contextItemKeys: [q3.key]
  };
  const p3 = newPhase({ items: [q4] });
  p3.prevPhasesResponse = [p1.key, p2.key];
  const document = newDesignDocument('Reporting a colleague', [p1, p2, p3]);
  return {
    document: deepFreeze(document),
    keys: { p1: p1.key, p2: p2.key, p3: p3.key, q1: q1.key, q2: q2.key, q3: q3.key, r1: r1.key, q4: q4.key }
  };
}

export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/** The keys of the phases, in order. */
export function phaseKeys(document) {
  return document.phases.map((phase) => phase.key);
}

/** The keys of a phase's items, in order. */
export function itemKeys(document, phaseKey) {
  return document.phases.find((phase) => phase.key === phaseKey).items.map((item) => item.key);
}

export function phaseOf(document, phaseKey) {
  return document.phases.find((phase) => phase.key === phaseKey);
}

/**
 * The key rules the document breaks: `unique-key`,
 * `previous-phase-not-earlier` and `context-item-not-in-phase`.
 * @returns {string[]}
 */
export function keyRuleErrors(document) {
  const errors = [];
  const seen = new Set();
  const earlier = [];
  for (const phase of document.phases) {
    for (const key of [phase.key, ...phase.items.map((item) => item.key)]) {
      if (seen.has(key)) {
        errors.push(`unique-key ${key}`);
      }
      seen.add(key);
    }
    for (const key of phase.prevPhasesResponse) {
      if (!earlier.includes(key)) {
        errors.push(`previous-phase-not-earlier ${phase.key} ${key}`);
      }
    }
    const itemKeysOfPhase = phase.items.map((item) => item.key);
    for (const key of phase.externalServices?.contextItemKeys ?? []) {
      if (!itemKeysOfPhase.includes(key)) {
        errors.push(`context-item-not-in-phase ${phase.key} ${key}`);
      }
    }
    earlier.push(phase.key);
  }
  return errors;
}
