import { itemEditorOf } from './registry.js';
import { UnsupportedItemCard } from './UnsupportedItem.jsx';
import './design-editor-items.scss';

/**
 * The open question card's content (slot `ItemCardBody`, #1555, #1558):
 * what the participant reads, edited by the card of the item's type in the
 * registry (registry.js), or shown read-only when the editor cannot edit it.
 *
 * Props: `{ store, state, phase, item, itemIndex }`.
 */
export default function ItemCardBody(props) {
  const editor = itemEditorOf(props.item);
  if (!editor) {
    return <UnsupportedItemCard {...props} />;
  }
  const Card = editor.card;
  return <Card {...props} />;
}
