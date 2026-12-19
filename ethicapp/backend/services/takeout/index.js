import { createTakeoutProcessor } from "./takeout-processor.js";
import { takeoutRequestsStore } from "./takeout-requests.store.js";

export { TAKEOUT_STATUS } from "./takeout-requests.store.js";

// The processor of the ethicapp web process (see takeout-processor.js), which
// assembles each package with takeout-package-builder.js.
export const takeoutProcessor = createTakeoutProcessor({ store: takeoutRequestsStore });

export { takeoutRequestsStore };

// Starts the periodic processing; called once by the web server entry point.
export function startTakeoutProcessor() {
    takeoutProcessor.start();
    return takeoutProcessor;
}
