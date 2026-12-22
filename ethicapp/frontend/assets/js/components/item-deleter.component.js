// The delete button of an item in the design editor. Once the designer
// confirms, `onDelete` deletes the item (#1329: the editor also removes its
// key from the phase's context items).
function ItemDeleterController($translate, $window) {
    const vm = this;

    vm.deleteItem = function () {
        $translate("delete_item_confirmation_message").then(function (confirmationMessage) {
            if ($window.confirm(confirmationMessage)) {
                vm.onDelete();
            }
        });
    };
}

ItemDeleterController.$inject = ["$translate", "$window"];

const itemDeleterComponent = {
    bindings: {
        onDelete: "&",
    },
    controller: ItemDeleterController,
    template:   `
    <div class="item-deleter">
        <button class="btn btn-default btn-sm" ng-click="$ctrl.deleteItem()">
            <i class="fa-solid fa-trash text-danger"></i>
            {{ 'delete_item_button_text' | translate }}
        </button>
    </div>
    `,
};

export default itemDeleterComponent;
