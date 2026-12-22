import { detailRowKey, isRowActivationKey, isRowInDetail } from "../helpers/response-detail.js";

// A team phase's response table (#1378): one column per item of the phase,
// of any type (`phaseData.items`, helpers/dashboard-item-views.js), the
// group's figures in its summary row, and the messages of the group's chat.
// The rows and figures come built (helpers/dashboard-data-joiners.js).
export const GROUP_RESULTS_TABLE_TEMPLATE =
    "/assets/static/views/teacher/fragments/group-results-table.template.html";

let groupPhaseTableDirective = function() {
    return {
        restrict: "E",
        scope:    {
            phaseData:        "<",  // The phase's descriptor, items and rows
            participantQuery: "<?",  // The dashboard's participant search (#894)
            detailSelection:  "<?",  // What the response detail panel shows (#896)
            onSelectResponse: "&?",
            onSelectGroup:    "&?"
        },
        bindToController: true,
        controllerAs:     "gptCtrl",
        controller:       function() {
            const gptCtrl = this;

            gptCtrl.templateUrl = GROUP_RESULTS_TABLE_TEMPLATE;

            gptCtrl.getParticipantCount = function() {
                return gptCtrl.phaseData?.state?.filter(pd => !pd.groupStatistics).length ?? 0;
            };

            // The response detail panel (#896): its rows are highlighted,
            // each row is known by its key so the focus can come back to it,
            // and Enter or Space opens a row as a click does.
            gptCtrl.isRowInDetail = function(row) {
                return isRowInDetail(gptCtrl.detailSelection, row);
            };

            gptCtrl.detailKey = function(row) {
                return detailRowKey(row);
            };

            gptCtrl.onRowKeydown = function(event, row) {
                if (isRowActivationKey(event)) {
                    event.preventDefault();
                    gptCtrl.onRowClick(row);
                }
            };

            // Every row has a detail, whatever its items' types: an item the
            // dashboard cannot show says so there.
            gptCtrl.onRowClick = function(row) {
                if (row?.groupStatistics && typeof gptCtrl.onSelectGroup === "function") {
                    gptCtrl.onSelectGroup({
                        group:     row,
                        phaseData: gptCtrl.phaseData,
                    });
                    return;
                }

                if (!row?.groupStatistics && typeof gptCtrl.onSelectResponse === "function") {
                    gptCtrl.onSelectResponse({
                        response:  row,
                        phaseData: gptCtrl.phaseData,
                    });
                }
            };
        },
        template: `
        <div>
            <ng-include src="gptCtrl.templateUrl"></ng-include>
        </div>`,
    };
};

export { groupPhaseTableDirective };
