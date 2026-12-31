// What a case's visibility change reports (#1602, epic #1504). When a case
// becomes private, through the case form (casesApi.update), the sharing
// switch (casesApi.updateVisibility) or the publication dialog
// (casesApi.updateSharing), the server turns the public designs that use it
// private and lists their ids in `affectedDesignIds`; it also counts, in
// `designsKeepingAccess`, the designs of other teachers that keep reading
// the case (#934, #939, epic #923).
//
// The AngularJS CasesCatalogService broadcast those designs on $rootScope
// ("caseVisibilityUpdatedDesigns") and the pages translated the messages of
// case-visibility-result.js with $translate. Here the outcome returns them:
// the page says so with `messages`, each `{ key, params }` for `t(key,
// params)`, and a page that lists designs updates `affectedDesignIds`.
import {
  caseAffectedDesignIds,
  caseDesignsKeepingAccess,
  caseVisibilityResultMessages,
  isCaseMadePrivate
} from '@ethicapp/teacher-helpers/case-visibility-result.js';

/**
 * The outcome of a save that may have changed the case's visibility.
 * @param {object|null|undefined} result - What casesApi.update,
 *     updateVisibility or updateSharing resolved.
 * @param {string|null|undefined} previousVisibility - The case's visibility
 *     before the save.
 * @returns {{
 *   caseId: number|null,
 *   visibility: string|null,
 *   madePrivate: boolean,
 *   affectedDesignIds: number[],
 *   designsKeepingAccess: number|null,
 *   messages: { key: string, params: { count: number } }[]
 * }} `affectedDesignIds` are the designs the save made private, `messages`
 *   what the page says, in order: those designs (#934), then, when the
 *   save took a public case private, the designs of other teachers that
 *   keep it (#939).
 */
export function caseVisibilityOutcome(result, previousVisibility) {
  const caseId = Number(result?.id);
  const visibility = typeof result?.visibility === 'string' ? result.visibility : null;
  return {
    caseId: Number.isSafeInteger(caseId) && caseId > 0 ? caseId : null,
    visibility,
    madePrivate: isCaseMadePrivate(previousVisibility, visibility),
    affectedDesignIds: caseAffectedDesignIds(result),
    designsKeepingAccess: caseDesignsKeepingAccess(result),
    messages: caseVisibilityResultMessages(result, previousVisibility)
      .map(({ key, values }) => ({ key, params: values }))
  };
}
