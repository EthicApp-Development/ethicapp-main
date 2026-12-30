import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';

function menuItems(menu) {
  return menu ? [...menu.querySelectorAll('[role="menuitem"]')] : [];
}

/**
 * An activity's "⋯" menu (#1579, epic #1503), the entries of the row's
 * `menu` (rowMenuEntries of helpers/activities-table.js, by tab): Bootstrap's
 * dropdown, opened and closed here, as the designs library's RowMenu. An
 * entry the activity cannot use stays in the menu with its reason, marked
 * aria-disabled, and choosing it does nothing. Escape and a click outside
 * close the menu; the arrow keys, Home and End move between entries.
 *
 * - `title`: the activity's title, for the toggle's name
 *   "<activities_more_actions>: <title>".
 * - `entries`, `disabled` (an action on the row is running), `onRun(entry)`.
 */
export default function ActivityRowMenu({ title, entries, disabled = false, onRun }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const toggleRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();
  const label = `${t('activities_more_actions')}: ${title}`;

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    menuItems(menuRef.current).find((item) => item.getAttribute('aria-disabled') !== 'true')?.focus();

    const closeOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, [open]);

  const close = ({ focusToggle = false } = {}) => {
    setOpen(false);
    if (focusToggle) {
      toggleRef.current?.focus();
    }
  };

  const handleKeyDown = (event) => {
    const items = menuItems(menuRef.current);
    const index = items.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      close({ focusToggle: true });
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      (event.key === 'Home' ? items[0] : items[items.length - 1])?.focus();
    } else if (event.key === 'Tab') {
      close();
    }
  };

  const choose = (entry) => {
    if (entry.disabled) {
      return;
    }
    close({ focusToggle: true });
    onRun(entry);
  };

  return (
    <div className="dropdown activities-row-menu" ref={rootRef}>
      <button
        ref={toggleRef}
        type="button"
        className="btn btn-outline-secondary btn-sm activities-row-menu-toggle"
        aria-haspopup="menu"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={open ? menuId : undefined}
        aria-label={label}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        <i className="fa-solid fa-ellipsis" aria-hidden="true" />
      </button>
      {open && (
        <ul ref={menuRef} id={menuId} className="dropdown-menu show activities-menu" role="menu" aria-label={label} onKeyDown={handleKeyDown}>
          {entries.map((entry) => (
            <li key={entry.id} role="none" data-action={entry.id}>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={`dropdown-item activities-menu-link${entry.disabled ? ' activities-menu-link-disabled' : ''}`}
                aria-disabled={entry.disabled ? 'true' : undefined}
                onClick={() => choose(entry)}
              >
                <i className={entry.icon} aria-hidden="true" />
                <span className="activities-menu-label">{t(entry.key)}</span>
                {entry.reason && <span className="activities-menu-reason">{t(entry.reason.key, entry.reason.params)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
