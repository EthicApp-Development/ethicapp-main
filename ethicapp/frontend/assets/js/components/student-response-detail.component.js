// One student's answers to a phase, in the response detail panel of the
// teacher's activity dashboard (#896, epic #892): each item through its
// type's detail template (helpers/dashboard-item-views.js, #1378), such as a
// semantic differential's scale, poles and justification, or a note that the
// item's type is not available yet. `response` is the student's live table
// row, so new answers show as they arrive.

import { detailItems, scaleOptions } from "../helpers/response-detail.js";

function StudentResponseDetailController() {
    const $ctrl = this;

    $ctrl.items = [];

    // One answer per item, kept and updated in place, so the templates'
    // repeats see the same list on every digest.
    const answersByItem = new Map();

    $ctrl.$onChanges = function(changes) {
        if (changes.phaseData) {
            $ctrl.items = detailItems($ctrl.phaseData);
            answersByItem.clear();
        }
    };

    $ctrl.buildScaleOptions = function(item) {
        return scaleOptions(item);
    };

    $ctrl.getResponseValue = function(item) {
        return $ctrl.response?.[`r${item.number}`] ?? null;
    };

    $ctrl.getResponseComment = function(item) {
        return $ctrl.response?.[`commentR${item.number}`] || "";
    };

    // The student's answer to an item as the item's detail template reads
    // it: a list of one answer, without a name.
    $ctrl.itemAnswers = function(item) {
        if (!answersByItem.has(item.number)) {
            answersByItem.set(item.number, [{ userId: null, value: null, comment: null }]);
        }
        const answers = answersByItem.get(item.number);
        answers[0].userId = $ctrl.response?.userId ?? null;
        answers[0].value = $ctrl.getResponseValue(item);
        answers[0].comment = $ctrl.getResponseComment(item) || null;
        return answers;
    };

    // A student's answer carries no name: the panel's heading names them.
    $ctrl.answerName = function() {
        return null;
    };
}

export default {
    bindings: {
        response:   "<",
        phaseData:  "<",
        // The activity case's videos (#785), for the videos in the items.
        caseVideos: "<",
    },
    controller:  [StudentResponseDetailController],
    templateUrl: "/assets/static/views/teacher/fragments/student-response-detail.template.html",
};
