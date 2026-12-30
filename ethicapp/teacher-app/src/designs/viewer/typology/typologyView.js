// Small readers the claim typology panel and its questions share (#1554,
// epic #1505), over the AngularJS viewer's helpers, claimTypology.js and
// case-analyses.js: what a refused generation means, the stance badges in
// Bootstrap 5, and the time a typology was generated.
import { designRefusalOf, DESIGN_REFUSAL_CODES } from '../../api/designRefusals.js';
import { isApiError } from '../../../api/apiError.js';

// The refusals of POST /designs/:id/analyses/:serviceId/generate, as the
// outcomes claimTypologyGenerateNotice() reads (the AngularJS
// DesignAnalysesService.generateAnalysis answers them).
const GENERATE_OUTCOMES = Object.freeze({
  [DESIGN_REFUSAL_CODES.DESIGN_ANALYSIS_PROCESSING]: 'busy',
  [DESIGN_REFUSAL_CODES.DESIGN_ANALYSIS_NOT_APPLICABLE]: 'not-applicable',
  [DESIGN_REFUSAL_CODES.DESIGN_CHANGED]: 'changed',
  [DESIGN_REFUSAL_CODES.DESIGN_ANALYSIS_SERVICE_DISABLED]: 'disabled'
});

/**
 * The outcome of a generation request that rejected: "busy",
 * "not-applicable", "changed" or "disabled" for the server's refusals, any
 * other 409 being "busy" and any 503 "disabled", as the AngularJS client
 * reads them; "error" for anything else.
 */
export function generateRefusalOutcome(error) {
  const refusal = designRefusalOf(error);
  if (refusal && Object.hasOwn(GENERATE_OUTCOMES, refusal.code)) {
    return GENERATE_OUTCOMES[refusal.code];
  }
  if (isApiError(error) && error.status === 409) {
    return 'busy';
  }
  if (isApiError(error) && error.status === 503) {
    return 'disabled';
  }
  return 'error';
}

// claimTypology.js names Bootstrap 3 label classes; these are their
// Bootstrap 5 badges.
const STANCE_BADGES = Object.freeze({
  'label-success': 'text-bg-success',
  'label-danger': 'text-bg-danger',
  'label-info': 'text-bg-info',
  'label-warning': 'text-bg-warning'
});

/** The badge classes of a stance of claimTypologyStance(). */
export function stanceBadgeClass(stance) {
  return `badge ${STANCE_BADGES[stance?.labelClass] ?? 'text-bg-secondary'}`;
}

function twoDigits(value) {
  return String(value).padStart(2, '0');
}

/**
 * A time as "yyyy-MM-dd HH:mm" in the browser's time zone, as the AngularJS
 * panel writes when the typology was generated; "" for none.
 */
export function formatGeneratedAt(value) {
  if (!value) {
    return '';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const day = [date.getFullYear(), twoDigits(date.getMonth() + 1), twoDigits(date.getDate())].join('-');
  return `${day} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
}
