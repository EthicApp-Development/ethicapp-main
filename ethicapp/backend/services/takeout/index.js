import { reportPublicBaseUrlProblem } from "../../config/public-base-url.config.js";
import { createTakeoutProcessor } from "./takeout-processor.js";
import { takeoutRequestsStore } from "./takeout-requests.store.js";

export { TAKEOUT_STATUS } from "./takeout-requests.store.js";

// The processor of the ethicapp web process (see takeout-processor.js), which
// assembles each package with takeout-package-builder.js.
export const takeoutProcessor = createTakeoutProcessor({ store: takeoutRequestsStore });

export { takeoutRequestsStore };

// Starts the periodic processing; called once by the web server entry point.
// Without a valid public base URL, ethicapp keeps running and every takeout
// request fails with PUBLIC_BASE_URL_NOT_CONFIGURED; this says so once.
export function startTakeoutProcessor() {
    reportPublicBaseUrlProblem();
    takeoutProcessor.start();
    return takeoutProcessor;
}
