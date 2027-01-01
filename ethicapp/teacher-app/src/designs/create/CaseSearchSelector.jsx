import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from '../../i18n/useTranslation.js';
import { CASE_SEARCH_MIN_LENGTH } from '../../cases/api/casesApi.js';
import { casePageTarget, newCaseTarget } from '../designLinks.js';
import { CASE_SELECTOR_VARIANTS } from './caseChoice.js';
import { caseLabel } from './newDesignForm.js';
import CaseResultRow from './CaseResultRow.jsx';
import ChosenCasePreview from './ChosenCasePreview.jsx';
import { useRecentCases } from './useRecentCases.js';
import { useSearchResults } from './useSearchResults.js';
import { reactHref } from '../../shell/navigation.js';

/**
 * A design's case (#1553, epic #1505): a search over the cases the teacher
 * may point a design at (GET /cases/search, from two characters), the case
 * chosen, and "Remove". The case is optional. The arrow keys move through
 * the list and Enter chooses (`aria-activedescendant`).
 *
 * - `selectedCase`, `onSelect(caseItem)`, `onClear()`;
 * - `search(query)`: casesApi.search;
 * - `disabled`: shows the case without changing it (the design editor while
 *   it is read-only, #1555);
 * - `variant`: CASE_SELECTOR_VARIANTS, LINE by default. PREVIEW (the create
 *   page, #1644, frames C and D of docs/design/design-create/) gives each
 *   result its authors, language, visibility and "De otro docente", ends
 *   the list with how many cases matched and "Crear caso", and shows the
 *   chosen case as ChosenCasePreview, whose "Cambiar caso" brings the
 *   search back until the teacher chooses, presses Escape or leaves it;
 * - `loadRecentCases()`: casesApi.own; with it, the focused empty field
 *   lists "Tus casos recientes";
 * - `languages` (GET /languages) and `teacherId`, for the richer rows and
 *   the preview; `previewKickerKey`, the preview's line above the title;
 * - `help`: a help text under the search field.
 */
export default function CaseSearchSelector({
  selectedCase,
  onSelect,
  onClear,
  search,
  disabled = false,
  variant = CASE_SELECTOR_VARIANTS.LINE,
  loadRecentCases = null,
  languages = [],
  teacherId = null,
  previewKickerKey,
  help = null
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const listId = useId();
  const inputRef = useRef(null);
  const previewing = variant === CASE_SELECTOR_VARIANTS.PREVIEW;
  const textOf = (caseItem) => (previewing ? '' : caseLabel(caseItem));
  const [text, setText] = useState(() => textOf(selectedCase));
  const [seenCase, setSeenCase] = useState(selectedCase);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  // "Cambiar caso": the search replaces the preview while a case stays chosen.
  const [changing, setChanging] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const { results, searching } = useSearchResults(open ? text : '', search, { minLength: CASE_SEARCH_MIN_LENGTH });
  const recent = useRecentCases(loadRecentCases);

  // A case chosen elsewhere (the URL's preselection) shows in the field.
  if (selectedCase !== seenCase) {
    setSeenCase(selectedCase);
    setText(textOf(selectedCase));
  }

  useEffect(() => {
    if (focusRequest > 0) {
      inputRef.current?.focus();
    }
  }, [focusRequest]);

  const query = text.trim();
  const searchingCases = query.length >= CASE_SEARCH_MIN_LENGTH;
  const listingRecent = Boolean(loadRecentCases) && query === '';
  const options = searchingCases ? results : (listingRecent ? recent.cases : []);
  const showList = open && (searchingCases || (listingRecent && (recent.loading || recent.cases.length > 0)));
  const waiting = searchingCases ? searching : recent.loading;
  const optionId = (index) => `${listId}-option-${index}`;

  const choose = (caseItem) => {
    setOpen(false);
    setActiveIndex(-1);
    setChanging(false);
    setText(textOf(caseItem));
    onSelect(caseItem);
  };

  const stopChanging = () => {
    setChanging(false);
    setOpen(false);
    setText('');
  };

  const handleKeyDown = (event) => {
    if (!showList || options.length === 0) {
      if (event.key === 'Escape') {
        setOpen(false);
        if (changing) {
          stopChanging();
        }
      }
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((index) => (index + step + options.length) % options.length);
    } else if (event.key === 'Enter' && activeIndex >= 0) {
      event.preventDefault();
      choose(options[activeIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    }
  };

  const handleFocus = () => {
    if (loadRecentCases) {
      recent.request();
      setOpen(true);
      setActiveIndex(-1);
    }
  };

  // Leaving the selector while changing the case keeps the case chosen.
  const handleBlur = (event) => {
    if (changing && !event.currentTarget.contains(event.relatedTarget)) {
      stopChanging();
    }
  };

  if (previewing && selectedCase && !changing) {
    return (
      <div className="design-case-selector">
        <ChosenCasePreview
          caseItem={selectedCase}
          languages={languages}
          teacherId={teacherId}
          kickerKey={previewKickerKey}
          disabled={disabled}
          onChange={() => {
            setChanging(true);
            setText('');
            setFocusRequest((count) => count + 1);
          }}
          onRemove={() => {
            setText('');
            onClear();
          }}
        />
      </div>
    );
  }

  const listLabel = searchingCases ? t('design_associated_case_label') : t('design_create_case_recent');

  return (
    <div className="design-case-selector" onBlur={handleBlur}>
      <label className="form-label" htmlFor={inputId}>{t('design_associated_case_label')}</label>
      <div className="designs-search-field">
        <input
          ref={inputRef}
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
          onFocus={handleFocus}
          onKeyDown={handleKeyDown}
          onBlur={() => setOpen(false)}
        />
        <i className="fa-solid fa-magnifying-glass designs-search-icon" aria-hidden="true" />
        {showList && (
          <ul
            id={listId}
            className={`list-group design-case-selector-results${previewing ? ' design-case-selector-results-rich' : ''}`}
            role="listbox"
            aria-label={listLabel}
          >
            {!searchingCases && (
              <li className="list-group-item design-case-results-heading" role="presentation">{t('design_create_case_recent')}</li>
            )}
            {waiting && <li className="list-group-item text-body-secondary" role="presentation">{t('loading')}</li>}
            {!waiting && searchingCases && results.length === 0 && (
              <li className="list-group-item text-body-secondary" role="presentation">{t('designs_create_case_no_results')}</li>
            )}
            {!waiting && options.map((caseItem, index) => (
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
                {previewing
                  ? <CaseResultRow caseItem={caseItem} query={searchingCases ? query : ''} languages={languages} teacherId={teacherId} />
                  : caseLabel(caseItem)}
              </li>
            ))}
            {previewing && searchingCases && !waiting && (
              <li
                className="list-group-item design-case-results-footer"
                role="presentation"
                // Keeps the field focused, so the list stays open for the link.
                onMouseDown={(event) => event.preventDefault()}
              >
                {results.length > 0 && (
                  <>
                    {results.length === 1
                      ? t('design_create_case_results_one')
                      : t('design_create_case_results_other', { count: results.length })}
                    {' '}
                  </>
                )}
                {t('design_create_case_missing')}{' '}
                <Link to={newCaseTarget()}>{t('ethical_cases_new_title')}</Link>
              </li>
            )}
          </ul>
        )}
      </div>
      {help}
      {!previewing && !selectedCase && <p className="form-text">{t('design_no_case_associated')}</p>}
      {!previewing && selectedCase && (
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
