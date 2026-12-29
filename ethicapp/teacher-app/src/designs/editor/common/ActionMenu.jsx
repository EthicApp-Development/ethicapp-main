import { useEffect, useId, useRef, useState } from 'react';

function enabledItems(menu) {
  return menu ? [...menu.querySelectorAll('[role="menuitem"]:not(:disabled)')] : [];
}

/**
 * A "⋯" menu of the design editor (#1555, frame D of
 * docs/design/design-editor/): a button that opens a Bootstrap dropdown
 * menu, with the keyboard of a menu button. Arrow keys, Home and End move
 * between the actions, Escape closes it and gives the focus back to the
 * button, and a click outside or Tab closes it.
 *
 * `actions`: `{ id, label, icon?, danger?, disabled?, separatorBefore?,
 * onSelect() }`. The menu closes and the focus goes back to its button
 * before `onSelect` runs, so a dialog it opens returns the focus there.
 */
export default function ActionMenu({ label, actions, disabled = false, className = '' }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const buttonRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    enabledItems(menuRef.current)[0]?.focus();
    const closeOutside = (event) => {
      if (!menuRef.current?.contains(event.target) && !buttonRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onMenuKeyDown = (event) => {
    const items = enabledItems(menuRef.current);
    const index = items.indexOf(document.activeElement);
    const focusAt = (next) => items[(next + items.length) % items.length]?.focus();
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusAt(index + 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        focusAt(index - 1);
        break;
      case 'Home':
        event.preventDefault();
        focusAt(0);
        break;
      case 'End':
        event.preventDefault();
        focusAt(items.length - 1);
        break;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close();
        break;
      case 'Tab':
        setOpen(false);
        break;
      default:
        break;
    }
  };

  const onButtonKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
    }
  };

  return (
    <div className={`dropdown design-editor-menu ${className}`.trim()}>
      <button
        ref={buttonRef}
        type="button"
        className="btn btn-sm btn-light design-editor-icon-button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={onButtonKeyDown}
      >
        <i className="fa-solid fa-ellipsis" aria-hidden="true" />
      </button>
      {open && (
        <ul
          ref={menuRef}
          id={menuId}
          className="dropdown-menu show design-editor-menu-list"
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
        >
          {actions.map((action) => (
            <li key={action.id} role="none">
              {action.separatorBefore && <hr className="dropdown-divider" />}
              <button
                type="button"
                role="menuitem"
                className={`dropdown-item${action.danger ? ' text-danger' : ''}`}
                disabled={action.disabled}
                tabIndex={-1}
                onClick={() => {
                  close();
                  action.onSelect();
                }}
              >
                {action.icon && <i className={`${action.icon} me-2`} aria-hidden="true" />}
                {action.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
