import phaseDescriptionTemplatesRegistry, {
    compactPhaseDescriptionTemplatesRegistry,
} from "./templates/dashboard/phase-description-templates.registry.js";
import { groupingAlgorithmLabelKey, phaseModeLabelKey } from "../helpers/phase-labels.js";
import {
    phaseDescriptionType,
    phaseQuestions,
    previousPhaseNumbers,
    unavailableItemCount,
} from "../helpers/phase-description-view.js";

// The phase's items as its template shows them, by design type. A v2 design
// (#1329) is described as a semantic differential design.
let designTransformers = {
    semantic_differential: transformSemanticDifferentialPhase,
    ranking: transformRankingPhase
};

function transformSemanticDifferentialPhase(ctrl) {
    ctrl.phaseQuestions = phaseQuestions(ctrl.designObject, ctrl.phaseDetails);
    ctrl.unavailableItemCount = unavailableItemCount(ctrl.designObject, ctrl.phaseDetails);
}

function transformRankingPhase(ctrl) {
    ctrl.phaseActors = ctrl.phaseDetails.roles.map(actor => ({
        name: actor.name,
        justificationRequired: actor.type === 'order',
        minJustificationLength: actor.wc || 0
    }));
}

const phaseDescriptionDirective = function() {
    return {
        restrict: 'E',
        scope: {
            phaseNumber:  "<",
            designObject: "<",
            // The case's videos (#785), when the view has the case: durations
            // and availability for the videos in the texts.
            caseVideos:   "<",
            // The condensed variant for the activity dashboard's rail (#894):
            // the external services go to their own card, and `expanded`
            // shows the features and instructions above the questions.
            compact:      "<?",
            expanded:     "<?",
        },
        bindToController: true,
        controllerAs: 'ctrl',
        controller: function($scope) {
            const ctrl = this;
        
            ctrl.$onInit = function() {            
                const phaseNumber = ctrl.phaseNumber;
                if (!phaseNumber) {
                    console.error(`[phaseDescription] Invalid phase number: ${phaseNumber}`);
                    return;
                }
    
                ctrl.phaseDetails = ctrl.designObject.phases[phaseNumber - 1];
                if (!ctrl.phaseDetails) {
                    console.error(`[phaseDescription] Missing phase details for phase number: ${phaseNumber}`);
                    return;
                }
    
                ctrl.phaseMode = ctrl.phaseDetails.mode;
                // The labels are translated; only known names are used as keys.
                ctrl.phaseModeLabelKey = phaseModeLabelKey(ctrl.phaseDetails.mode);
                ctrl.groupingAlgorithmLabelKey = groupingAlgorithmLabelKey(ctrl.phaseDetails.grouping_algorithm);
                ctrl.previousPhaseNumbers =
                    previousPhaseNumbers(ctrl.designObject, ctrl.phaseDetails);
    
                const designType = phaseDescriptionType(ctrl.designObject);
                const transformer = designTransformers[designType];
    
                if (!transformer) {
                    console.warn(`[phaseDescription] Unsupported phase type: ${designType}`);
                    return;
                }
                
                $scope.$applyAsync(() => transformer(ctrl));
            };

            ctrl.getTemplateUrl = function() {
                const designType = phaseDescriptionType(ctrl.designObject);
                if (!designType) {
                    // console.warn(`[phaseDescription] Waiting for designObject to be ready...`);
                    return '/assets/static/views/teacher/fragments/default-phase-description.html';
                }

                const registry = ctrl.compact
                    ? compactPhaseDescriptionTemplatesRegistry
                    : phaseDescriptionTemplatesRegistry;
                const templateUrl = registry[designType];
                if (!templateUrl) {
                    console.error(`[phaseDescription] No template found for design type: ${designType}`);
                    return '/assets/static/views/teacher/fragments/default-phase-description.html';
                }
                return templateUrl;
            };            
        },
        // Every phase description lists the phase's external services and their
        // settings (#757): the design view, and the activity's design and
        // progress tabs. The compact variant leaves them to the dashboard's
        // AI services card.
        template: '<div ng-include="ctrl.getTemplateUrl()"></div>'
            + '<phase-external-services-summary ng-if="ctrl.phaseDetails && !ctrl.compact"'
            + ' phase="ctrl.phaseDetails"></phase-external-services-summary>'
    };
};

export { phaseDescriptionDirective };
