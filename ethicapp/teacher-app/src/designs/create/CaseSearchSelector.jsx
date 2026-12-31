import { useId, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { CASE_SEARCH_MIN_LENGTH } from '../../cases/api/casesApi.js';
import { casePageTarget } from '../designLinks.js';
import { caseLabel } from './newDesignForm.js';
import { useSearchResults } from './useSearchResults.js';
import { reactHref } from '../../shell/navigation.js';

/**
 * The case of a new design (#1553, epic #1505), a port of the AngularJS
 * `case-search-selector` (components/case-search-selector.component.js):
 * a search over the cases the teacher may point a design at (GET
 * /cases/search, from two characters), the case chosen, and "Remove". The
 * case is optional.
 *
 * - `selectedCase`, `onSelect(caseItem)`, `onClear()`;
 * - `search(query)`: casesApi.search;
 * - `disabled`: shows the case without changing it (the design editor while
 *   it is read-only, #1555).
 */
export default function CaseSearchSelector({ selectedCase, onSelect, onClear, search, disabled = false }) {
  const { t } = useTranslation();
  const inputId = useId();
  const listId = useId();
  const [text, setText] = useState(() => caseLabel(selectedCase));
  const [seenCase, setSeenCase] = useState(selectedCase);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const { results, searching } = useSearchResults(open ? text : '', search, { minLength: CASE_SEARCH_MIN_LENGTH });

  // A case chosen elsewhere (the URL's preselection) shows in the field.
  if (selectedCase !== seenCase) {
    setSeenCase(selectedCase);
    setText(caseLabel(selectedCase));
  }

  const choose = (caseItem) => {
    setOpen(false);
    setActiveIndex(-1);
    setText(caseLabel(caseItem));
    onSelect(caseItem);
  };

  const handleKeyDown = (event) => {
    if (!open || results.length === 0) {
      if (event.key === 'Escape') {
        setOpen(false);
      }
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((index) => (index + step + results.length) % results.length);
    } else if (event.key === 'Enter' && activeIndex >= 0) {
      event.preventDefault();
      choose(results[activeIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    }
  };

  const showList = open && text.trim().length >= CASE_SEARCH_MIN_LENGTH;
  const optionId = (index) => `${listId}-option-${index}`;

  return (
    <div className="design-case-selector">
      <label className="form-label" htmlFor={inputId}>{t('design_associated_case_label')}</label>
      <div className="designs-search-field">
        <input
          id={inputId}
          type="text"
          className="form-control"
          autoComplete="off"
          placeholder={t('design_associated_case_placeholder')}
          value={text}
          disabled={disabled}
          aria-autocomplete="list"
          aria-controls={showList ? listId : undefined}
          aria-activedescendant={showList && activeIndex >= 0 ? optionId(activeIndex) : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setOpen(true);
            setActiveIndex(-1);
          }}
          onKeyDown={handleKeyDown}
          onBlur={() => setOpen(false)}
        />
        <i className="fa-solid fa-magnifying-glass designs-search-icon" aria-hidden="true" />
        {showList && (
          <ul id={listId} className="list-group design-case-selector-results" role="listbox" aria-label={t('design_associated_case_label')}>
            {searching && <li className="list-group-item text-body-secondary" role="presentation">{t('loading')}</li>}
            {!searching && results.length === 0 && (
              <li className="list-group-item text-body-secondary" role="presentation">{t('designs_create_case_no_results')}</li>
            )}
            {!searching && results.map((caseItem, index) => (
              <li
                key={caseItem.id}
                id={optionId(index)}
                role="option"
                aria-selected={index === activeIndex ? 'true' : 'false'}
                className={`list-group-item list-group-item-action${index === activeIndex ? ' active' : ''}`}
                // Chosen on mousedown, before the field's blur closes the list.
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(caseItem);
                }}
              >
                {caseLabel(caseItem)}
              </li>
            ))}
          </ul>
        )}
      </div>
      {!selectedCase && <p className="form-text">{t('design_no_case_associated')}</p>}
      {selectedCase && (
        <p className="form-text design-case-selector-current">
          <strong>{t('design_associated_case_current')}</strong>:{' '}
          <a href={reactHref(casePageTarget(selectedCase.id))}>{caseLabel(selectedCase)}</a>{' '}
          <button
            type="button"
            className="btn btn-link btn-sm p-0 align-baseline"
            disabled={disabled}
            onClick={() => {
              setText('');
              onClear();
            }}
          >
            {t('remove')}
          </button>
        </p>
      )}
    </div>
  );
}
