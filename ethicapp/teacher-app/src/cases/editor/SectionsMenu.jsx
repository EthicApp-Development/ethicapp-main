import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { goToCaseSection } from './caseEditorFocus.js';
import SectionMark from './SectionMark.jsx';

/**
 * "Secciones" (#1607; frame J): the section index as a menu in the editor
 * bar, below 1200 px, where the page has no room for the index column.
 * Choosing a section closes the menu, scrolls to it and focuses its heading;
 * Escape closes it and returns to the button.
 *
 * Props: `{ sections }`, caseFormSections.
 */
export default function SectionsMenu({ sections }) {
  const { t } = useTranslation();
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const buttonRef = useRef(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    containerRef.current?.querySelector('[role="menuitem"]')?.focus();
    const closeOutside = (event) => {
      if (!containerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, [open]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const moveFocus = (event) => {
    const items = [...containerRef.current.querySelectorAll('[role="menuitem"]')];
    const index = items.indexOf(document.activeElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      items[(next + items.length) % items.length]?.focus();
    }
  };

  return (
    <div className="case-editor-sections-menu" ref={containerRef}>
      <button
        ref={buttonRef}
        type="button"
        className="btn btn-outline-secondary btn-sm"
        aria-haspopup="menu"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <i className="fa-solid fa-bars me-1" aria-hidden="true" />
        {t('case_editor_sections_menu')}
      </button>
      {open && (
        <ul
          id={menuId}
          className="dropdown-menu show case-editor-sections-list"
          role="menu"
          aria-label={t('case_editor_sections_menu')}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              close();
            } else {
              moveFocus(event);
            }
          }}
        >
          {sections.map((section) => (
            <li key={section.id} role="none">
              <button
                type="button"
                role="menuitem"
                className="dropdown-item d-flex align-items-center justify-content-between gap-3"
                onClick={() => {
                  setOpen(false);
                  goToCaseSection(section.id);
                }}
              >
                <span>{t(section.titleKey)}</span>
                <SectionMark section={section} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
