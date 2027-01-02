import { Fragment } from 'react';
import { Link } from 'react-router';
import { useTranslation } from '../../i18n/useTranslation.js';
import { summaryLinkTarget } from './summaryLinks.js';

function DroppedTags({ tags }) {
  const { t } = useTranslation();
  return tags.map((tag, index) => (
    <li key={`tag-${index}`}>
      {t('takeout_import_dropped_tag')} <code>{tag.code}</code> ({t(tag.reasonKey)})
    </li>
  ));
}

// Codes the server wrote (service ids, finding codes), separated by a comma and
// a space, so the values read apart on screen, in copied text and for screen
// readers. Both locales write the separator the same way.
function CodeList({ codes }) {
  return codes.map((code, index) => (
    <Fragment key={index}>{index > 0 && ', '}<code>{code}</code></Fragment>
  ));
}

function Reasons({ reasons }) {
  const { t } = useTranslation();
  return reasons.map((reason, index) => <li key={`reason-${index}`}>{t(reason.key)}</li>);
}

// One case or design: its title (the teacher's own text, drawn as text), its
// outcome, its link once the archived items are known, and its details.
function ItemRow({ row, kind, seeKey, children }) {
  const { t } = useTranslation();
  const target = summaryLinkTarget(kind, row.link);
  return (
    <li className={row.failed ? 'text-danger' : undefined}>
      <strong>{row.title || t('takeout_import_untitled')}</strong>
      {' — '}{t(row.outcomeKey)}
      {target && <> <Link to={target}>{t(seeKey)}</Link></>}
      {children}
    </li>
  );
}

function CaseRow({ row }) {
  const hasDetails = row.reasons.length > 0 || row.droppedTags.length > 0;
  return (
    <ItemRow row={row} kind="cases" seeKey="takeout_import_see_cases">
      {hasDetails && (
        <ul>
          <Reasons reasons={row.reasons} />
          <DroppedTags tags={row.droppedTags} />
        </ul>
      )}
    </ItemRow>
  );
}

function DesignRow({ row }) {
  const { t } = useTranslation();
  const hasDetails = row.reasons.length > 0 || row.droppedTags.length > 0 || row.missingCaseTitle !== null ||
    row.findingsCount > 0 || row.unregisteredServiceIds.length > 0;
  return (
    <ItemRow row={row} kind="designs" seeKey="takeout_import_see_designs">
      {hasDetails && (
        <ul>
          <Reasons reasons={row.reasons} />
          {row.missingCaseTitle !== null && (
            <li>
              {t('takeout_import_missing_case')} <span>{row.missingCaseTitle || t('takeout_import_untitled')}</span>
            </li>
          )}
          <DroppedTags tags={row.droppedTags} />
          {row.unregisteredServiceIds.length > 0 && (
            <li>
              {t('takeout_import_unregistered_services')} <CodeList codes={row.unregisteredServiceIds} />
            </li>
          )}
          {row.findingsCount > 0 && (
            <li className="text-body-secondary">
              {t('takeout_import_findings', { count: row.findingsCount })}
              {row.findingCodes.length > 0 && <> (<CodeList codes={row.findingCodes} />)</>}
            </li>
          )}
        </ul>
      )}
    </ItemRow>
  );
}

/**
 * The summary of a completed import (#1582): the totals per outcome for cases, designs and activities, then each
 * case and design with its outcome, reasons and details.
 * @param {{ summary: object }} props - A view of takeoutImportSummaryView.
 */
export default function TakeoutImportSummary({ summary }) {
  const { t } = useTranslation();
  return (
    <div className="takeout-import-summary mb-3">
      <h3 className="h6">{t('takeout_import_summary_title')}</h3>
      <ul className="list-unstyled takeout-import-totals">
        {summary.totals.filter((total) => total.counts.length > 0).map((total) => (
          <li key={total.kind}>
            <strong>{t(total.labelKey)}:</strong>{' '}
            {total.counts.map((entry, index) => (
              <span key={entry.outcome}>
                {t(entry.key)}: {entry.count}{index < total.counts.length - 1 && ' · '}
              </span>
            ))}
          </li>
        ))}
      </ul>
      {summary.activities > 0 && <p className="text-body-secondary">{t('takeout_import_activities_note')}</p>}
      {summary.empty && <p className="text-body-secondary">{t('takeout_import_summary_empty')}</p>}

      {summary.cases.length > 0 && (
        <div>
          <h4 className="h6">{t('takeout_import_summary_cases')}</h4>
          <ul className="takeout-import-items">
            {summary.cases.map((row, index) => <CaseRow key={index} row={row} />)}
          </ul>
        </div>
      )}

      {summary.designs.length > 0 && (
        <div>
          <h4 className="h6">{t('takeout_import_summary_designs')}</h4>
          <ul className="takeout-import-items">
            {summary.designs.map((row, index) => <DesignRow key={index} row={row} />)}
          </ul>
        </div>
      )}
    </div>
  );
}
