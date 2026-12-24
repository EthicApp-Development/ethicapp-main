// The controls of a running activity, in the dashboard's activity bar (#893):
// start the next phase and end the activity, both held for 2.5 s
// (`hold-to-confirm`), restart the phase in progress through a confirmation
// dialog (epic #1414, #1423, services/phase-restart-dialog.service.js), or
// the reports once the activity is finished. A tooltip
// on hover and keyboard focus explains the hold; it is also each button's
// accessible description. Escape hides it while it is hovered or focused,
// until both the pointer and the focus leave the button (`dismissible-tip`,
// #956).
let activityControlsDirective = function() {
    return {
        restrict: "E",
        scope:    {
            isFinished:  "<", // Boolean: Determines if the activity is finished
            isLastPhase: "<",
            parentCtrl:  "<"  // Reference to the parent controller
        },
        controller: ["$scope", "PhaseRestartDialogService", function($scope,
            PhaseRestartDialogService) {
            $scope.tipIds = {
                next: `activity-hold-tip-next-${$scope.$id}`,
                end:  `activity-hold-tip-end-${$scope.$id}`,
            };
            $scope.restartOpen = false;

            $scope.hasCurrentPhase = function() {
                return $scope.parentCtrl?.canRestartPhase?.() === true;
            };

            // One dialog at a time; the dialog itself sends one request.
            $scope.restartPhase = async function() {
                const context = $scope.parentCtrl?.restartContext?.();
                if (!context || $scope.restartOpen) {
                    return;
                }
                $scope.restartOpen = true;
                try {
                    const result = await PhaseRestartDialogService.open(context);
                    if (result) {
                        $scope.parentCtrl.afterPhaseRestart(result);
                    }
                } finally {
                    $scope.$applyAsync(() => {
                        $scope.restartOpen = false;
                    });
                }
            };

            $scope.startNextPhaseAndNotify = async function() {
                const phaseId = await $scope.parentCtrl.startNextPhase();
                if (phaseId) {
                    $scope.$emit("activity:phase-advanced", { phaseId });
                }
            };
        }],
        template: `
            <div class="activity-controls">
                <div ng-if="!isFinished" class="action-buttons">
                    <span ng-if="!isLastPhase" class="activity-hold"
                          dismissible-tip="activity-hold-tip-dismissed">
                        <button type="button" class="btn btn-default btn-sm hold-button"
                                hold-to-confirm hold-ms="2500"
                                on-confirm="startNextPhaseAndNotify()"
                                aria-describedby="{{ tipIds.next }}">
                            <i class="fa-solid fa-forward text-success" aria-hidden="true"></i>
                            {{ 'start_next_phase_button' | translate }}
                            <span class="hold-progress" aria-hidden="true"></span>
                        </button>
                        <span class="activity-hold-tip" role="tooltip" id="{{ tipIds.next }}">
                            <span class="activity-hold-tip-body">
                                {{ 'activity_hold_next_phase_tip' | translate }}
                            </span>
                        </span>
                    </span>
                    <button type="button" class="btn btn-default btn-sm activity-restart-button"
                            ng-if="hasCurrentPhase()"
                            ng-disabled="restartOpen"
                            ng-click="restartPhase()">
                        <i class="fa-solid fa-rotate-left text-warning" aria-hidden="true"></i>
                        {{ 'restart_phase_button' | translate }}
                    </button>
                    <span class="activity-hold"
                          dismissible-tip="activity-hold-tip-dismissed">
                        <button type="button" class="btn btn-default btn-sm hold-button"
                                hold-to-confirm hold-ms="2500"
                                on-confirm="parentCtrl.endActivity()"
                                aria-describedby="{{ tipIds.end }}">
                            <i class="fa-solid fa-stop-circle text-danger" aria-hidden="true"></i>
                            {{ 'end_activity_button' | translate }}
                            <span class="hold-progress" aria-hidden="true"></span>
                        </button>
                        <span class="activity-hold-tip" role="tooltip" id="{{ tipIds.end }}">
                            <span class="activity-hold-tip-body">
                                {{ 'activity_hold_end_activity_tip' | translate }}
                            </span>
                        </span>
                    </span>
                </div>

                <div ng-if="isFinished" class="report-buttons">
                    <button type="button" class="btn btn-default btn-sm"
                            ng-click="parentCtrl.openActivityReports()">
                        <i class="fa-solid fa-file-export text-primary" aria-hidden="true"></i>
                        {{ 'activity_reports_button' | translate }}
                    </button>
                </div>
            </div>
        `
    };
};

export { activityControlsDirective };
