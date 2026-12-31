// Where an imported item of the import summary leads (#1582): the case
// library or the React designs library, on its Archived tab for an archived
// item. takeoutImportSummaryView of the AngularJS helpers gives each row a
// `link` built for the AngularJS page ("#!/cases?tab=archived",
// "/teacher/designs?tab=archived"), or null while the archived items are not
// known; this turns it into a target of cases/caseLinks.js or
// designs/designLinks.js, which DesignLink draws: a router link for a React
// page, a full navigation for an AngularJS one (the case library until
// sub-issue 04 of epic #1504).
import { casesLibraryTarget } from '../../cases/caseLinks.js';
import { designsLibraryTarget } from '../../designs/designLinks.js';

const ARCHIVED_TAB = /[?&]tab=archived(?:&|$)/;

/**
 * @param {"cases"|"designs"} kind
 * @param {string|null} link - A summary row's `link`.
 * @returns {{ kind: string, to?: string, href?: string }|null}
 */
export function summaryLinkTarget(kind, link) {
  if (typeof link !== 'string' || link === '') {
    return null;
  }
  const archived = ARCHIVED_TAB.test(link);
  if (kind === 'designs') {
    return designsLibraryTarget(archived ? { tab: 'archived' } : {});
  }
  return casesLibraryTarget(archived ? { tab: 'archived' } : {});
}
