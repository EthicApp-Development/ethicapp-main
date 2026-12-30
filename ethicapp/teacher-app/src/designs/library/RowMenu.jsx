import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';

function menuItems(menu) {
  return [...menu.querySelectorAll('[role="menuitem"]')];
}

/**
 * A row's "⋯" menu (#1553, epic #1505), the entries of rowMenuEntries()
 * (designs-table.js): Bootstrap's dropdown, opened and closed here. A
 * disabled entry stays in the menu with its reason, marked aria-disabled,
 * and choosing it does nothing. Escape and a click outside close the menu;
 * the arrow keys move between entries.
 *
 * - `title`: the design's title, for the toggle's name
 *   "<designs_more_actions>: <title>".
 * - `entries`, `disabled`, `onRun(entry)`.
 */
export default function RowMenu({ title, entries, disabled = false, onRun }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const toggleRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();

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
    <div className="dropdown designs-row-menu" ref={rootRef}>
      <button
        ref={toggleRef}
        type="button"
        className="btn btn-outline-secondary btn-sm designs-row-menu-toggle"
        aria-haspopup="menu"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={open ? menuId : undefined}
        aria-label={`${t('designs_more_actions')}: ${title}`}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        <i className="fa-solid fa-ellipsis" aria-hidden="true" />
      </button>
      {open && (
        <ul
          ref={menuRef}
          id={menuId}
          className="dropdown-menu show designs-menu"
          role="menu"
          aria-label={`${t('designs_more_actions')}: ${title}`}
          onKeyDown={handleKeyDown}
        >
          {entries.map((entry) => (
            <li key={entry.id} role="none" className={entry.danger ? 'designs-menu-danger' : undefined}>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={[
                  'dropdown-item designs-menu-link',
                  entry.danger && !entry.disabled && 'designs-menu-link-danger',
                  entry.disabled && 'designs-menu-link-disabled'
                ].filter(Boolean).join(' ')}
                aria-disabled={entry.disabled ? 'true' : undefined}
                onClick={() => choose(entry)}
              >
                <i className={entry.icon} aria-hidden="true" />
                <span className="designs-menu-label">{t(entry.key)}</span>
                {entry.reason && (
                  <span className="designs-menu-reason">{t(entry.reason.key, entry.reason.params)}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
