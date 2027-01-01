import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';

function menuItems(menu) {
  return menu ? [...menu.querySelectorAll('[role="menuitem"]')] : [];
}

/**
 * A case's "⋯" menu (#1604, epic #1504), the entries of the row's `menu`
 * (buildCaseRow of the case model): Bootstrap's dropdown, opened and closed
 * here, as the Activities page's ActivityRowMenu. Delete comes last, set
 * apart; an entry the case cannot use stays in the menu with its reason,
 * marked aria-disabled, and choosing it does nothing. Escape and a click
 * outside close the menu; the arrow keys, Home and End move between
 * entries.
 *
 * An entry with an `href` (the case view's "Open PDF", #1641) is a link
 * that opens in a new tab, so the browser treats it as one (middle click,
 * copy link); choosing it closes the menu, and Space opens it as Enter
 * does, as Space runs the other entries.
 *
 * - `title`: the case's title, for the toggle's name
 *   "<cases_more_actions>: <title>".
 * - `label`: the toggle's name instead, where the case is the page's own
 *   (the case view's head says "<cases_more_actions>", #1606).
 * - `toggleClassName`: the toggle's size, small by default.
 * - `entries`, `disabled` (an action on the row is running), `onRun(entry)`
 *   for the entries that are not links.
 */
export default function CaseRowMenu({ title, label: givenLabel, toggleClassName = 'btn-sm', entries, disabled = false, onRun }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const toggleRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();
  const label = givenLabel ?? `${t('cases_more_actions')}: ${title}`;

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
    } else if (event.key === ' ' && document.activeElement?.tagName === 'A' && items.includes(document.activeElement)) {
      // A button entry runs on Space by itself; a link entry would scroll.
      event.preventDefault();
      document.activeElement.click();
    }
  };

  const itemClassName = (entry) => [
    'dropdown-item cases-menu-link',
    entry.disabled ? 'cases-menu-link-disabled' : '',
    entry.danger && !entry.disabled ? 'cases-menu-link-danger' : ''
  ].filter(Boolean).join(' ');

  const itemContent = (entry) => (
    <>
      <i className={entry.icon} aria-hidden="true" />
      <span className="cases-menu-label">{t(entry.key)}</span>
      {entry.reason && <span className="cases-menu-reason">{t(entry.reason.key, entry.reason.params)}</span>}
    </>
  );

  const choose = (entry) => {
    if (entry.disabled) {
      return;
    }
    close({ focusToggle: true });
    onRun(entry);
  };

  return (
    <div className="dropdown cases-row-menu" ref={rootRef}>
      <button
        ref={toggleRef}
        type="button"
        className={['btn btn-outline-secondary', toggleClassName, 'cases-row-menu-toggle'].filter(Boolean).join(' ')}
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
        <ul ref={menuRef} id={menuId} className="dropdown-menu show cases-menu" role="menu" aria-label={label} onKeyDown={handleKeyDown}>
          {entries.map((entry) => (
            <li key={entry.id} role="none" data-action={entry.id} className={entry.danger ? 'cases-menu-danger' : undefined}>
              {entry.href && !entry.disabled ? (
                <a
                  href={entry.href}
                  target="_blank"
                  rel="noreferrer"
                  role="menuitem"
                  tabIndex={-1}
                  className={itemClassName(entry)}
                  onClick={() => close({ focusToggle: true })}
                >
                  {itemContent(entry)}
                </a>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className={itemClassName(entry)}
                  aria-disabled={entry.disabled ? 'true' : undefined}
                  onClick={() => choose(entry)}
                >
                  {itemContent(entry)}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
