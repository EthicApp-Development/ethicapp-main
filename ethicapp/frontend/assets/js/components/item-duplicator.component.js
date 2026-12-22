// The duplicate button of an item in the design editor. `onDuplicate` copies
// the item (#1329: the copy gets a new key). The button is disabled when
// `canDuplicate` is false: the phase holds the limit of the item's type
// (#1397).
const itemDuplicatorComponent = {
    bindings: {
        onDuplicate:  "&",
        canDuplicate: "<?",
    },
    template: `
        <div class="item-duplicator">
            <button class="btn btn-default btn-sm" ng-click="$ctrl.onDuplicate()"
                ng-disabled="$ctrl.canDuplicate === false">
                <i class="fa-regular fa-copy text-primary"></i>
                {{ 'duplicate_item_button_text' | translate }}
            </button>
        </div>
    `,
};

export default itemDuplicatorComponent;
