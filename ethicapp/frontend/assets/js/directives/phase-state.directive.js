// A started phase's response table in the activity dashboard: the
// individual or the team table, by the phase's mode. Both show the phase's
// items of any type (#1378).
let phaseStateDirective = function() {
    return {
        restrict: "E",
        scope:    {
            phaseData:        "<",
            // The dashboard's participant search (#894): the tables show
            // the rows whose participant's name contains it.
            participantQuery: "<?",
            // What the response detail panel shows (#896): its rows are
            // highlighted in the tables.
            detailSelection:  "<?",
            onSelectResponse: "&?",
            onSelectGroup:    "&?"
        },
        bindToController: true,
        controllerAs:     "ctrl",
        controller:       function() {},
        templateUrl:      "/assets/static/views/teacher/fragments/phase-state.template.html"
    };
};

export { phaseStateDirective };
