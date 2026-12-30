// Reordering a list by dragging (#1555, epic #1505; decision 3 of
// docs/design/design-editor/): the outline's phase rows, and the questions of
// a phase. Native HTML drag and drop, no library: the lists are short, a row
// is dragged by its handle, and every drag has a menu equivalent ("Mover
// arriba", "Mover abajo", "Mover a la posición…") for keyboard users, so
// nothing here needs keyboard dragging or touch sensors.
//
// A drop over the upper half of a row places the dragged row before it, over
// the lower half after it; the row shows where (`data-drop`). Each list has
// its own hook: a row dragged from one list is not accepted by another.
import { useCallback, useRef, useState } from 'react';

const DRAG_TYPE = 'application/x-ethicapp-design-editor';

/**
 * The index a dragged row ends at, among the list without it, when dropped
 * before or after the row at `targetIndex`.
 * @param {number} fromIndex
 * @param {number} targetIndex
 * @param {boolean} after
 */
export function dropIndex(fromIndex, targetIndex, after) {
  const index = targetIndex + (after ? 1 : 0);
  return fromIndex < index ? index - 1 : index;
}

function isAfter(event) {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientY > rect.top + rect.height / 2;
}

/**
 * @param {{ keys: string[], onMove: (key: string, toIndex: number) => void,
 *     disabled?: boolean }} options - `keys`: the rows' keys in order;
 *     `onMove(key, toIndex)`: a row dropped where it changes the order.
 * @returns {{ handleProps: (key: string) => object, rowProps: (key: string) => object,
 *     draggingKey: string|null }}
 */
export function useReorderDrag({ keys, onMove, disabled = false }) {
  const dragged = useRef(null);
  const [draggingKey, setDraggingKey] = useState(null);
  const [target, setTarget] = useState(null);

  const end = useCallback(() => {
    dragged.current = null;
    setDraggingKey(null);
    setTarget(null);
  }, []);

  const handleProps = (key) => ({
    draggable: !disabled,
    onDragStart(event) {
      if (disabled) {
        event.preventDefault();
        return;
      }
      dragged.current = key;
      setDraggingKey(key);
      const transfer = event.dataTransfer;
      if (transfer) {
        transfer.effectAllowed = 'move';
        transfer.setData(DRAG_TYPE, key);
        transfer.setData('text/plain', key);
        const row = event.currentTarget.closest('[data-drag-row]');
        if (row && typeof transfer.setDragImage === 'function') {
          transfer.setDragImage(row, 16, 16);
        }
      }
    },
    onDragEnd: end
  });

  const rowProps = (key) => ({
    'data-drag-row': key,
    'data-dragging': draggingKey === key ? 'true' : undefined,
    'data-drop': target?.key === key ? (target.after ? 'after' : 'before') : undefined,
    onDragOver(event) {
      if (dragged.current === null) {
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'move';
      }
      const after = isAfter(event);
      setTarget((previous) => (previous?.key === key && previous.after === after ? previous : { key, after }));
    },
    onDragLeave(event) {
      if (!event.currentTarget.contains(event.relatedTarget)) {
        setTarget((previous) => (previous?.key === key ? null : previous));
      }
    },
    onDrop(event) {
      const from = dragged.current;
      if (from === null) {
        return;
      }
      event.preventDefault();
      const fromIndex = keys.indexOf(from);
      const targetIndex = keys.indexOf(key);
      const after = isAfter(event);
      end();
      if (fromIndex < 0 || targetIndex < 0) {
        return;
      }
      const toIndex = dropIndex(fromIndex, targetIndex, after);
      if (toIndex !== fromIndex) {
        onMove(from, toIndex);
      }
    }
  });

  return { handleProps, rowProps, draggingKey };
}
