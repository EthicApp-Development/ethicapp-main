import DesignLink from '../../designs/DesignLink.jsx';
import { designsLibraryTarget, newDesignTarget } from '../../designs/designLinks.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import AiBadge from './AiBadge.jsx';
import DesignPreview from './DesignPreview.jsx';
import { designRowId } from './launchDesigns.js';

const SEARCH_INPUT_ID = 'launch-design-search';

// "n designs with errors · Review in Designs", filtered by "With errors".
function ErrorsLine({ count, as: Tag = 'span' }) {
  const { t } = useTranslation();
  if (count <= 0) {
    return null;
  }

  return (
    <Tag className="launch-design-list-errors">
      {t(count === 1 ? 'launch_wizard_errors_one' : 'launch_wizard_errors_other', { count })}
      {' · '}
      <DesignLink target={designsLibraryTarget({ status: 'errors' })}>{t('launch_wizard_review_in_designs')}</DesignLink>
    </Tag>
  );
}

function NoDesigns({ designsWithErrors }) {
  const { t } = useTranslation();

  return (
    <div>
      <div className="alert alert-info">
        <span>{t('empty_launch_designs_message')}</span>{' '}
        <DesignLink target={newDesignTarget()}>{t('empty_launch_designs_link')}</DesignLink>.{' '}
        <span>{t('empty_launch_designs_then_return')}</span>
      </div>
      <ErrorsLine count={designsWithErrors} as="p" />
    </div>
  );
}

function DesignRow({ row, selected, preview, onSelect, onChooseAndContinue }) {
  const { t } = useTranslation();

  return (
    <div className={`launch-design-row${selected ? ' is-selected' : ''}`} id={designRowId(row.id)}>
      {/* A double click selects the design and moves on to step 2. */}
      <label className="launch-design-row-main" onDoubleClick={() => onChooseAndContinue(row.id)}>
        <input
          type="radio"
          name="launch-design"
          className="launch-design-radio"
          value={row.id}
          checked={selected}
          onChange={() => onSelect(row.id)}
        />
        <span className="launch-design-row-text">
          <span className="launch-design-row-title">{row.title}</span>
          <span className="launch-design-row-meta">
            <span className="launch-design-row-phases">{`${t(row.phaseCountKey, { count: row.phaseCount })} · `}</span>
            <span>{row.caseTitle ? `${t('launch_wizard_case_label')} ${row.caseTitle}` : t('design_no_case_associated')}</span>
          </span>
        </span>
        <span className="launch-design-row-side">
          {row.usesAiServices && <AiBadge />}
          <span className="launch-design-row-when">{t(row.summary.key, row.summary.params)}</span>
        </span>
      </label>
      {selected && preview && (
        <div className="launch-design-inline-preview">
          <DesignPreview preview={preview} inline />
        </div>
      )}
    </div>
  );
}

function DesignList({
  list, visibleRows, hasMore, onShowMore, search, onSearch, selectedId, preview, onSelect, onChooseAndContinue
}) {
  const { t } = useTranslation();
  const shown = list.rows.length;

  return (
    <div className="launch-wizard-list-column">
      <div className="launch-wizard-tools">
        <div className="launch-wizard-search">
          <label htmlFor={SEARCH_INPUT_ID} className="visually-hidden">{t('search_designs')}</label>
          <input
            id={SEARCH_INPUT_ID}
            className="form-control"
            type="search"
            autoComplete="off"
            placeholder={t('launch_wizard_search_placeholder')}
            value={search}
            onChange={(event) => onSearch(event.target.value)}
          />
          <i className="fa-solid fa-magnifying-glass launch-wizard-search-icon" aria-hidden="true" />
        </div>
        <p className="launch-wizard-order" role="status">
          {t(shown === 1 ? 'launch_wizard_order_one' : 'launch_wizard_order_other', { count: shown })}
        </p>
      </div>

      <div className="launch-design-list">
        <div role="radiogroup" aria-label={t('launch_wizard_designs_label')}>
          {visibleRows.map((row) => (
            <DesignRow
              key={row.id}
              row={row}
              selected={row.id === selectedId}
              preview={preview}
              onSelect={onSelect}
              onChooseAndContinue={onChooseAndContinue}
            />
          ))}
        </div>

        {shown === 0 && <p className="launch-design-list-empty">{t('empty_launch_designs_search_message')}</p>}

        <div className="launch-design-list-footer">
          {shown > 0 && (
            <span>
              {t('launch_wizard_showing', { shown: visibleRows.length, total: shown })}
              {hasMore && (
                <>
                  {' · '}
                  <button type="button" className="btn btn-link launch-design-show-more" onClick={onShowMore}>
                    {t('launch_wizard_show_more')}
                  </button>
                </>
              )}
            </span>
          )}
          <ErrorsLine count={list.designsWithErrors} />
        </div>
      </div>
    </div>
  );
}

function ChooseSummary({ selectedTitle, routeDesignUnavailable }) {
  const { t } = useTranslation();

  if (selectedTitle !== null) {
    return <span>{t('launch_wizard_chosen')} <strong>{selectedTitle}</strong></span>;
  }
  if (routeDesignUnavailable) {
    return (
      <span className="launch-wizard-actions-error" role="alert">
        <i className="fa fa-exclamation-circle me-1" aria-hidden="true" />
        {t('launch_wizard_error_route_design')}
      </span>
    );
  }
  return <span>{t('launch_wizard_nothing_chosen')}</span>;
}

function LoadFailed({ onRetry }) {
  const { t } = useTranslation();

  return (
    <div className="alert alert-danger d-flex flex-wrap align-items-center gap-2" role="alert">
      <span>{t('launch_wizard_load_failed')}</span>
      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onRetry}>
        {t('launch_wizard_retry')}
      </button>
    </div>
  );
}

/**
 * Step 1 (#1581): choose a design, as the AngularJS wizard's first step
 * (#971). The teacher's launchable designs with a search, the count and the
 * designs left out for their errors, the preview of the chosen one, and the
 * action bar with "Cancel" and "Next".
 *
 * - `status`: the wizard's read (LAUNCH_DATA_STATUS);
 * - `list`: launchList() of launchDesigns.js, `visibleRows` its first rows;
 * - `selectedTitle`: the chosen design's title, null without one.
 */
export default function ChooseDesignStep({
  status,
  list,
  visibleRows,
  hasMore,
  onShowMore,
  search,
  onSearch,
  selectedId,
  selectedTitle,
  preview,
  routeDesignUnavailable,
  onSelect,
  onChooseAndContinue,
  onCancel,
  onNext,
  onRetry
}) {
  const { t } = useTranslation();

  let content;
  if (status === 'loading') {
    content = <p className="text-body-secondary" role="status">{t('loading')}</p>;
  } else if (status === 'failed') {
    content = <LoadFailed onRetry={onRetry} />;
  } else if (list.total === 0) {
    content = <NoDesigns designsWithErrors={list.designsWithErrors} />;
  } else {
    content = (
      <div className="launch-wizard-columns">
        <DesignList
          list={list}
          visibleRows={visibleRows}
          hasMore={hasMore}
          onShowMore={onShowMore}
          search={search}
          onSearch={onSearch}
          selectedId={selectedId}
          preview={preview}
          onSelect={onSelect}
          onChooseAndContinue={onChooseAndContinue}
        />
        <aside className="launch-wizard-preview-column" aria-label={t('launch_wizard_preview')}>
          {preview
            ? <DesignPreview preview={preview} />
            : <p className="launch-design-preview-empty">{t('launch_wizard_preview_empty')}</p>}
        </aside>
      </div>
    );
  }

  return (
    <section className="launch-wizard-choose-step">
      {content}
      <div className="launch-wizard-actions">
        <button type="button" className="btn btn-outline-secondary launch-wizard-action" onClick={onCancel}>
          {t('cancel')}
        </button>
        <p className="launch-wizard-actions-summary">
          <ChooseSummary selectedTitle={selectedTitle} routeDesignUnavailable={routeDesignUnavailable} />
        </p>
        <button type="button" className="btn btn-primary launch-wizard-action" disabled={selectedTitle === null} onClick={onNext}>
          {t('launch_wizard_next')} <i className="fa fa-arrow-right ms-1" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
