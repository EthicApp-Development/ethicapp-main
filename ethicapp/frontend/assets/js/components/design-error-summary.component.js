// The design editor's summary of what the server said about the design
// (#1329): the completeness errors it stored with the last save (#1325),
// grouped by phase and question in the design's current order, and the
// reasons it refused the last save, if it did (INVALID_DESIGN_DOCUMENT).
// Both come from helpers/design-error-view.js. Embedded videos the case does
// not hold (#787) are warnings that do not make the design incomplete.
const designErrorSummaryComponent = {
    bindings: {
        errorView:         "<",
        refusalView:       "<?",
        // Whether the server has said whether the design is complete.
        completenessKnown: "<",
        videoWarnings:     "<?",
        scrollTo:          "&",
    },
    template: `
<div class="panel panel-default design-error-summary">
    <div class="panel-heading">
        {{ 'validation_summary_title_text' | translate }}
    </div>
    <div class="panel-body">
        <div class="alert alert-danger design-save-refused" role="alert"
            ng-if="$ctrl.refusalView.count > 0" data-testid="design-save-refused">
            <p><strong>{{ 'design_save_refused_title' | translate }}</strong></p>
            <ul class="list-unstyled">
                <li ng-repeat="error in $ctrl.refusalView.list track by $index">
                    <span ng-if="error.itemNumber">{{ 'design_error_location_question' | translate:{
                        phase: error.phaseNumber, question: error.itemNumber } }}:</span>
                    <span ng-if="error.phaseNumber && !error.itemNumber">
                        {{ 'phase_title_prefix' | translate }} {{ error.phaseNumber }}:
                    </span>
                    {{ error.key | translate:error.params }}
                </li>
            </ul>
        </div>

        <div class="validation-errors" ng-if="!$ctrl.completenessKnown">
            <p>{{ 'design_completeness_unknown' | translate }}</p>
        </div>
        <div class="validation-errors"
            ng-if="$ctrl.completenessKnown && $ctrl.errorView.count === 0">
            <p>{{ 'valid_design_message' | translate }}</p>
        </div>
        <div class="validation-errors"
            ng-if="$ctrl.completenessKnown && $ctrl.errorView.count > 0"
            data-testid="design-completeness-errors">
            <p>{{ 'design_error_message' | translate }}</p>
            <p class="help-block">{{ 'design_errors_checked_on_save' | translate }}</p>

            <hr style="margin-bottom:1em">

            <div ng-if="$ctrl.errorView.design.length > 0" class="error-section">
                <h4>{{ 'global_errors_title' | translate }}</h4>
                <ul class="list-group">
                    <li class="list-group-item"
                        ng-repeat="error in $ctrl.errorView.design track by $index">
                        <span class="text-danger">{{ error.key | translate:error.params }}</span>
                    </li>
                </ul>
            </div>

            <div class="error-section"
                ng-repeat="phase in $ctrl.errorView.phases track by phase.key">
                <label>
                    {{ 'phase_title_prefix' | translate }} {{ phase.number }}
                </label>

                <ul class="list-group" ng-if="phase.errors.length > 0">
                    <li class="list-group-item"
                        ng-repeat="error in phase.errors track by $index"
                        ng-click="$ctrl.scrollTo({ phaseKey: phase.key })">
                        <span class="text-danger">{{ error.key | translate:error.params }}</span>
                    </li>
                </ul>

                <div ng-repeat="item in phase.items track by item.key">
                    <h6>{{ 'design_error_question' | translate:{ number: item.number } }}</h6>
                    <ul class="list-group">
                        <li class="list-group-item"
                            ng-repeat="error in item.errors track by $index"
                            ng-click="$ctrl.scrollTo({ phaseKey: phase.key })">
                            <span class="text-danger">
                                {{ error.key | translate:error.params }}
                            </span>
                        </li>
                    </ul>
                </div>

                <hr style="margin-bottom:1em">
            </div>
        </div>
        <div class="design-video-warnings" ng-if="$ctrl.videoWarnings.length > 0">
            <h5>{{ 'design_video_warnings_title' | translate }}</h5>
            <ul class="list-group">
                <li class="list-group-item design-video-warning"
                    ng-repeat="warning in $ctrl.videoWarnings track by $index"
                    data-video-id="{{ warning.videoId }}"
                    ng-click="$ctrl.scrollTo({ phaseKey: warning.phaseKey })">
                    <span class="text-warning">
                        <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
                        {{ 'design_video_not_in_case' | translate:{
                            phase: warning.phaseNumber, question: warning.questionNumber } }}
                        <strong class="design-video-warning-title">{{ warning.title }}</strong>
                    </span>
                </li>
            </ul>
        </div>
    </div>
</div>
    `,
};

export default designErrorSummaryComponent;
