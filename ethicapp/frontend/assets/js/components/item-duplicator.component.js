// The duplicate button of an item in the design editor. `onDuplicate` copies
// the item (#1329: the copy gets a new key).
const itemDuplicatorComponent = {
    bindings: {
        onDuplicate: "&",
    },
    template: `
        <div class="item-duplicator">
            <button class="btn btn-default btn-sm" ng-click="$ctrl.onDuplicate()">
                <i class="fa-regular fa-copy text-primary"></i>
                {{ 'duplicate_item_button_text' | translate }}
            </button>
        </div>
    `,
};

export default itemDuplicatorComponent;
