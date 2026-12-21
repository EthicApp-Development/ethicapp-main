// The delete icon of a phase in the design editor. Once the designer
// confirms, `onDelete({ index })` deletes the phase (#1329: the editor also
// removes its key from the later phases' previous phases).
const phaseDeleterDirective = function ($translate, $window) {
    return {
        restrict: 'A',
        scope: {
            phaseIndex: '<',
            onDelete: '&',
        },
        link: function (scope, element) {
            element.on('click', function (event) {
                event.preventDefault();
                event.stopPropagation();

                $translate('delete_phase_confirmation_message').then(function (confirmationMessage) {
                    if ($window.confirm(confirmationMessage)) {
                        scope.$applyAsync(function () {
                            scope.onDelete({ index: scope.phaseIndex });
                        });
                    }
                });
            });

            scope.$on('$destroy', function () {
                element.off('click');
            });
        },
    };
};

phaseDeleterDirective.$inject = ['$translate', '$window'];
export default phaseDeleterDirective;
