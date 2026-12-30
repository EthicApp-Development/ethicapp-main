// The downloads of an activity's reports page (#1578, epic #1503): one
// responses report per item type that activitiesApi.reports lists, and the
// chat transcript. They are server URLs the page opens in a new tab
// (`window.open(href, '_blank', 'noopener')`), built by the AngularJS page's
// helper (helpers/activity-report-downloads.js, through
// `@ethicapp/teacher-helpers`), so the files are the same.
// `includeSuperseded` adds what phase restarts replaced (epic #1414).
import { chatTranscriptUrl, itemTypeLabelKey, responsesReportUrl } from '@ethicapp/teacher-helpers/activity-report-downloads.js';

/**
 * @param {number} sessionId
 * @param {string[]} itemTypes - From activitiesApi.reports.
 * @param {{ includeSuperseded?: boolean }} [options]
 * @returns {{
 *   responses: { itemType: string, labelKey: string, href: string }[],
 *   chatTranscript: { href: string },
 * }}
 */
export function reportDownloads(sessionId, itemTypes, { includeSuperseded = false } = {}) {
  const options = { includeSuperseded: includeSuperseded === true };
  return {
    responses: (Array.isArray(itemTypes) ? itemTypes : []).map((itemType) => ({
      itemType,
      labelKey: itemTypeLabelKey(itemType),
      href: responsesReportUrl(sessionId, itemType, options)
    })),
    chatTranscript: { href: chatTranscriptUrl(sessionId, options) }
  };
}
