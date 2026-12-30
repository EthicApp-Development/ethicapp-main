// Reading an ethicapp-design/v2 document by keys (#1552, epic #1505): where
// a phase or an item is, how the editor numbers it, and a short label for an
// item. Phases and items share one key space (canonical-schemas/design/
// README.md, "Keys and references"), so a key names one or the other.
import { toPlainText } from '@ethicapp/shared/rich-text/richText.js';
import { DESIGN_V2_SCHEMA_VERSION } from '@ethicapp/common/design-templates/design-v2.template.js';

/** The longest item label, as the context items picker cuts its excerpts. */
export const ITEM_LABEL_LENGTH = 80;

export function isDesignDocument(document) {
  return document !== null && typeof document === 'object'
    && document.schemaVersion === DESIGN_V2_SCHEMA_VERSION
    && Array.isArray(document.phases);
}

export function phasesOf(document) {
  return Array.isArray(document?.phases) ? document.phases : [];
}

export function itemsOf(phase) {
  return Array.isArray(phase?.items) ? phase.items : [];
}

/**
 * The phase with the key, its index, and the number the editor shows (one
 * more than the index); null when no phase has it.
 * @returns {{ phase: object, phaseIndex: number, phaseNumber: number }|null}
 */
export function findPhase(document, phaseKey) {
  const phaseIndex = phasesOf(document).findIndex((phase) => phase?.key === phaseKey);
  if (phaseIndex < 0) {
    return null;
  }
  return { phase: document.phases[phaseIndex], phaseIndex, phaseNumber: phaseIndex + 1 };
}

/**
 * The item with the key, its phase, and both positions; null when no item
 * has it.
 * @returns {{ item: object, itemIndex: number, itemNumber: number,
 *     phase: object, phaseIndex: number, phaseNumber: number }|null}
 */
export function findItem(document, itemKey) {
  const phases = phasesOf(document);
  for (let phaseIndex = 0; phaseIndex < phases.length; phaseIndex += 1) {
    const itemIndex = itemsOf(phases[phaseIndex]).findIndex((item) => item?.key === itemKey);
    if (itemIndex >= 0) {
      const phase = phases[phaseIndex];
      return {
        item: phase.items[itemIndex],
        itemIndex,
        itemNumber: itemIndex + 1,
        phase,
        phaseIndex,
        phaseNumber: phaseIndex + 1
      };
    }
  }
  return null;
}

/**
 * A one-line plain-text excerpt of the item's question, for the outline,
 * the change descriptions and confirmations; empty when it has none. Every
 * item type defined so far writes its question as `q_text`, with
 * `q_text_content_type`.
 * @returns {string}
 */
export function itemLabel(item) {
  const definition = item?.definition ?? {};
  if (typeof definition.q_text !== 'string') {
    return '';
  }
  const plain = toPlainText(definition.q_text, definition.q_text_content_type)
    .replace(/\s+/gu, ' ')
    .trim();
  return plain.length > ITEM_LABEL_LENGTH ? `${plain.slice(0, ITEM_LABEL_LENGTH - 1)}…` : plain;
}

/**
 * What deleting a phase takes away, for its confirmation (frame E of
 * docs/design/design-editor/): its number, its items, and the later phases
 * that show its responses and would stop showing them. Null when no phase
 * has the key.
 * @returns {{ phaseKey: string, phaseNumber: number,
 *     items: Array<{ itemKey: string, itemNumber: number, itemType: string, itemLabel: string }>,
 *     shownIn: Array<{ phaseKey: string, phaseNumber: number }> }|null}
 */
export function phaseDeletionImpact(document, phaseKey) {
  const found = findPhase(document, phaseKey);
  if (!found) {
    return null;
  }
  return {
    phaseKey,
    phaseNumber: found.phaseNumber,
    items: itemsOf(found.phase).map((item, index) => ({
      itemKey: item.key,
      itemNumber: index + 1,
      itemType: item.type,
      itemLabel: itemLabel(item)
    })),
    shownIn: phasesOf(document)
      .map((phase, index) => ({ phase, phaseNumber: index + 1 }))
      .filter(({ phase }) => Array.isArray(phase?.prevPhasesResponse) && phase.prevPhasesResponse.includes(phaseKey))
      .map(({ phase, phaseNumber }) => ({ phaseKey: phase.key, phaseNumber }))
  };
}
