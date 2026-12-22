import { detailRowKey, isRowActivationKey, isRowInDetail } from "../helpers/response-detail.js";

// An individual phase's response table (#1378): one column per item of the
// phase, of any type (`phaseData.items`, helpers/dashboard-item-views.js).
// The rows come built (helpers/dashboard-data-joiners.js).
export const INDIVIDUAL_RESULTS_TABLE_TEMPLATE =
    "/assets/static/views/teacher/fragments/individual-results-table.template.html";

let individualPhaseTableDirective = function() {
    return {
        restrict: "E",
        scope:    {
            phaseData:        "<",
            participantQuery: "<?", // The dashboard's participant search (#894)
            detailSelection:  "<?", // What the response detail panel shows (#896)
            onSelectResponse: "&?"
        },
        bindToController: true,
        controllerAs:     "iptCtrl",
        controller:       function() {
            const iptCtrl = this;

            iptCtrl.templateUrl = INDIVIDUAL_RESULTS_TABLE_TEMPLATE;
            iptCtrl.sortedResponses = [];

            iptCtrl.initialize = function() {
                const state = iptCtrl.phaseData?.state;
                iptCtrl.sortedResponses = Array.isArray(state) ? [...state] : [];
            };

            iptCtrl.$onInit = function() {
                iptCtrl.initialize();
            };

            iptCtrl.$onChanges = function(changes) {
                if (changes.phaseData && changes.phaseData.currentValue) {
                    iptCtrl.initialize();
                }
            };

            // The response detail panel (#896): its rows are highlighted,
            // each row is known by its key so the focus can come back to it,
            // and Enter or Space opens a row as a click does.
            iptCtrl.isRowInDetail = function(row) {
                return isRowInDetail(iptCtrl.detailSelection, row);
            };

            iptCtrl.detailKey = function(row) {
                return detailRowKey(row);
            };

            iptCtrl.onResponseRowKeydown = function(event, response) {
                if (isRowActivationKey(event)) {
                    event.preventDefault();
                    iptCtrl.onResponseRowClick(response);
                }
            };

            iptCtrl.onResponseRowClick = function(response) {
                if (typeof iptCtrl.onSelectResponse === "function") {
                    iptCtrl.onSelectResponse({
                        response,
                        phaseData: iptCtrl.phaseData,
                    });
                }
            };
        },
        template: `
            <div>
                <ng-include src="iptCtrl.templateUrl"></ng-include>
            </div>
        `,
    };
};

export { individualPhaseTableDirective };
