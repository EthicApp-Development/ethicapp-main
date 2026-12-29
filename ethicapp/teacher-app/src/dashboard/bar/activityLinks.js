// Where the activity bar leads in the AngularJS app, until those pages are
// ported to React.

/** The AngularJS reports page of an activity (`#!/activities/:id/reports`). */
export function activityReportsUrl(sessionId) {
  return `/home#!/activities/${encodeURIComponent(sessionId)}/reports`;
}
