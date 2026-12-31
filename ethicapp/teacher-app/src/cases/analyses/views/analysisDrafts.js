// The drafts of the editable analysis views (#1605): the evidence inventory
// (evidence-inventory.js) and the topic listing (topic-listing.js), over the
// AngularJS helpers. React lists need a stable key per row, which the
// AngularJS views did not; the evidence inventory's rows carry a local
// `localKey`, dropped from what is stored. The AngularJS form trimmed what
// the teacher typed (`ng-trim`), and its `required` fields refused blank
// text; these do the same.
import { createEditableInventory, createEmptyExclusion, createEmptyFact } from '@ethicapp/teacher-helpers/evidence-inventory.js';

// The texts of an inventory's rows.
const FACT_TEXTS = Object.freeze(['group', 'label', 'statement', 'sourceQuote', 'countingNote']);
const EXCLUSION_TEXTS = Object.freeze(['label', 'statement', 'reason']);

/** A source of keys `${prefix}-1`, `${prefix}-2`... for the rows of a draft. */
export function createLocalKeys(prefix) {
  let next = 0;
  return () => {
    next += 1;
    return `${prefix}-${next}`;
  };
}

/** Whether a required text is missing: empty or only spaces. */
export function isBlankText(value) {
  return typeof value !== 'string' || value.trim() === '';
}

/**
 * An editable copy of an inventory document, sharing nothing with it, each
 * fact and exclusion with a `localKey` from `nextKey()`.
 */
export function createInventoryDraft(document, nextKey) {
  const copy = createEditableInventory(document);
  return {
    ...copy,
    facts: copy.facts.map((fact) => ({ ...fact, localKey: nextKey() })),
    exclusions: copy.exclusions.map((exclusion) => ({ ...exclusion, localKey: nextKey() }))
  };
}

/** A new fact, in the previous one's theme (createEmptyFact). */
export function newInventoryFact(previousFact, nextKey) {
  return { ...createEmptyFact(previousFact), localKey: nextKey() };
}

export function newInventoryExclusion(nextKey) {
  return { ...createEmptyExclusion(), localKey: nextKey() };
}

/** Whether a fact or an exclusion lacks its required statement. */
export function inventoryDraftMissesStatements(draft) {
  return [...(draft?.facts ?? []), ...(draft?.exclusions ?? [])]
    .some((item) => isBlankText(item?.statement));
}

function storedRow(row, texts) {
  const stored = { ...row };
  delete stored.localKey;
  for (const field of texts) {
    if (typeof stored[field] === 'string') {
      stored[field] = stored[field].trim();
    }
  }
  return stored;
}

/**
 * The document a draft saves (PUT /cases/:id/analyses/:serviceId): the
 * inventory with its rows' texts trimmed and without their local keys.
 */
export function inventoryDraftDocument(draft) {
  return {
    ...draft,
    facts: (draft?.facts ?? []).map((fact) => storedRow(fact, FACT_TEXTS)),
    exclusions: (draft?.exclusions ?? []).map((exclusion) => storedRow(exclusion, EXCLUSION_TEXTS))
  };
}

/** Whether a topic of a topic listing draft lacks its name or description. */
export function topicListingDraftMissesTexts(draft) {
  return (draft?.topics ?? []).some((topic) => isBlankText(topic?.topic) || isBlankText(topic?.description));
}

/** The topic listing draft with its topics' texts trimmed, as `ng-trim` kept them. */
export function trimmedTopicListingDraft(draft) {
  return {
    ...draft,
    topics: (draft?.topics ?? []).map((topic) => ({
      ...topic,
      topic: typeof topic.topic === 'string' ? topic.topic.trim() : topic.topic,
      description: typeof topic.description === 'string' ? topic.description.trim() : topic.description
    }))
  };
}
