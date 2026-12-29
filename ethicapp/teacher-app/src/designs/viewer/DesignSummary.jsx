import { useId } from 'react';
import { Link } from 'react-router';
import { ROW_ACTION_RESTORE } from '@ethicapp/teacher-helpers/designs-table.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { designLinks } from './designLinks.js';
import { formatDate, languageLabel } from './designViewerData.js';

// What the status chip's sentence says: why a design cannot be edited or
// launched, that it still has errors, or that it is ready.
function statusExplanationKey(summary) {
  if (!summary.available) {
    return 'designs_unavailable_tooltip';
  }
  return summary.valid ? 'valid_design_text' : 'invalid_design_warning_text';
}

function SummaryRow({ label, children }) {
  return (
    <div className="design-viewer-summary-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Author({ author }) {
  const { t } = useTranslation();

  if (!author.name) {
    return t('unknown');
  }
  return author.email ? <a href={`mailto:${author.email}`}>{author.name}</a> : author.name;
}

function OriginalDesign({ original }) {
  const { t } = useTranslation();
  const title = original.title || t('unknown');

  return original.id ? <Link to={designLinks.viewer(original.id)}>{title}</Link> : title;
}

function SummaryActions({ summary, onOpen, onRestore, restoring }) {
  const { t } = useTranslation();
  const { launch, primary } = summary.actions;
  const restores = primary?.id === ROW_ACTION_RESTORE;

  return (
    <div className="design-viewer-actions" role="group" aria-label={t('design_viewer_actions_label')}>
      {launch && (
        <button type="button" className="btn btn-primary btn-sm" onClick={() => onOpen(designLinks.launch(summary.id))}>
          <i className="fa-solid fa-rocket me-1" aria-hidden="true" />
          {t('launch_activity_button_text')}
        </button>
      )}
      {primary && !restores && (
        // designs_action_edit, designs_action_fix
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm"
          onClick={() => onOpen(designLinks.editor(summary.id))}
        >
          <i className={`${primary.icon} me-1`} aria-hidden="true" />
          {t(primary.key)}
        </button>
      )}
      {restores && (
        <button type="button" className="btn btn-outline-secondary btn-sm" disabled={restoring} onClick={onRestore}>
          <i className={`${primary.icon} me-1`} aria-hidden="true" />
          {t(primary.key)}
        </button>
      )}
    </div>
  );
}

/**
 * The design's summary in the viewer (#1554, epic #1505), the port of the
 * AngularJS `design-item` card of the design view: its status, with the
 * sentence that explains it; who wrote another teacher's design; its case,
 * language, tags, license, visibility, creation date, phases, planned
 * duration and lineage; and, for the teacher's own design, "Launch
 * activity" and the action the library offers for its state
 * (designViewerData.js viewerActions).
 *
 * - `summary`: designViewerData.js designSummary().
 * - `languages`: GET /languages, for the language's name.
 * - `onOpen(url)`: opens a link of designLinks.js (useOpenLink).
 * - `onRestore()`: restores an archived design; `restoring` while it runs.
 * - `shareControl`: the share switch, which sub-issue 05 (#1553,
 *   src/designs/share/) provides; nothing until it is mounted.
 */
export default function DesignSummary({
  summary,
  languages = [],
  onOpen,
  onRestore,
  restoring = false,
  shareControl = null
}) {
  const { t, locale } = useTranslation();
  const titleId = useId();
  const createdAt = formatDate(summary.createdAt, locale);
  const hasActions = summary.actions.launch || summary.actions.primary !== null;
  const showFooter = summary.own && (hasActions || shareControl);

  return (
    <section className="card design-viewer-summary" aria-labelledby={titleId}>
      <h3 className="visually-hidden" id={titleId}>{t('design_viewer_summary_title')}</h3>
      <div className="card-body">
        <p className="design-viewer-status">
          {/* designs_status_* keys, from designs-table.js statusLabel */}
          <span className={`design-viewer-status-chip is-${summary.statusLabel.tone}`}>
            {t(summary.statusLabel.key, summary.statusLabel.params)}
          </span>
          {summary.archived && (
            <span className="design-viewer-status-chip is-archived">{t('design_viewer_archived')}</span>
          )}
          <span className="text-body-secondary">{t(statusExplanationKey(summary))}</span>
        </p>
        <dl className="design-viewer-summary-list">
          {summary.author && (
            <SummaryRow label={t('author')}><Author author={summary.author} /></SummaryRow>
          )}
          <SummaryRow label={t('design_associated_case_label')}>
            {summary.caseInfo
              ? <a href={designLinks.case(summary.caseInfo.id)}>{summary.caseInfo.label}</a>
              : <span className="text-body-secondary">{t('design_no_case_associated')}</span>}
          </SummaryRow>
          <SummaryRow label={t('language')}>{languageLabel(summary.languageCode, languages)}</SummaryRow>
          {summary.tags.length > 0 && (
            <SummaryRow label={t('semantic_tags')}>
              <ul className="design-viewer-tags">
                {summary.tags.map((tag) => (
                  <li key={tag.id ?? tag.label} className="design-viewer-tag" title={tag.title || undefined}>
                    {tag.label}
                  </li>
                ))}
              </ul>
            </SummaryRow>
          )}
          <SummaryRow label={t('license')}>{summary.licenseCode}</SummaryRow>
          {/* visibility_public, visibility_private */}
          <SummaryRow label={t('visibility')}>{t(summary.visibilityKey)}</SummaryRow>
          {createdAt && <SummaryRow label={t('design_viewer_created')}>{createdAt}</SummaryRow>}
          <SummaryRow label={t('design_viewer_phases')}>{String(summary.phaseCount)}</SummaryRow>
          {summary.plannedDuration && (
            // design_planned_duration_summary, design_planned_duration_single_phase
            <SummaryRow label={t('design_planned_duration_label')}>
              {t(summary.plannedDuration.key, summary.plannedDuration.values)}
            </SummaryRow>
          )}
          {summary.original && (summary.original.id || summary.original.title) && (
            <SummaryRow label={t('original_design_title')}><OriginalDesign original={summary.original} /></SummaryRow>
          )}
          {summary.original?.author && (
            <SummaryRow label={t('original_design_author')}>{summary.original.author}</SummaryRow>
          )}
        </dl>
      </div>
      {showFooter && (
        <div className="card-footer design-viewer-summary-footer">
          <SummaryActions summary={summary} onOpen={onOpen} onRestore={onRestore} restoring={restoring} />
          {shareControl && <div className="design-viewer-share">{shareControl}</div>}
        </div>
      )}
    </section>
  );
}
