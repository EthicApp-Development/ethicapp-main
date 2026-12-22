import { reportItemTypes, reportsUrl } from "../helpers/activity-report-downloads.js";

// The teacher UI's client for the activity reports (#1375): the item types
// the activity has a responses report for, from GET /activity/:id/reports.
// Only the activity's creator can read them; the API answers 404 otherwise.

export function ActivityReportsService($http) {
    return {
        /**
         * The item types of the activity's item instances, such as
         * `semantic-differential`, in the order they first appear. Rejects
         * when the request fails.
         */
        async listItemTypes(sessionId) {
            const response = await $http.get(reportsUrl(sessionId));
            return reportItemTypes(response?.data);
        },
    };
}
