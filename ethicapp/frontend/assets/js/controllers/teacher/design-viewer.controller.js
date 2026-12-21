import { listedDesignPhases, listedDesignTitle } from "../../helpers/listed-design.js";
import { plannedDesignDurationText } from "../../helpers/phase-duration.js";

export function DesignViewerController($scope, $routeParams, $window, DesignCatalogService, CasesCatalogService,
    DesignPublicationService) {
    const vm = this;
    vm.designId = 0;
    // The listed design (#1326): its document is `vm.design.design`.
    vm.design = null;
    vm.associatedCase = null;
    vm.isDesignUnavailable = false;
    // The claim typology shown in each phase (#849), from claim-typology-panel.
    vm.claimTypology = null;

    vm.init = async function() {
        vm.designId = Number($routeParams.id);
        if (!isNaN(vm.designId)) {
            vm.design = await DesignCatalogService.getDesignById(vm.designId);
            if (!vm.design) {
                vm.isDesignUnavailable = true;
                $scope.$applyAsync();
                return;
            }

            await vm.loadAssociatedCase();

            $scope.$applyAsync(() => {
                // console.log(`[DesignViewerController::init] Design: ${JSON.stringify(vm.design)}`);
            });
        } else {
            console.error("[DesignViewerController::init] Design not found.");
            $scope.navigateTo("/error/404/2");
        }
    };

    vm.loadAssociatedCase = async function() {
        vm.associatedCase = null;
        if (!vm.designId) {
            return;
        }

        try {
            vm.associatedCase = await CasesCatalogService.getCaseByDesignId(vm.designId);
        } catch (error) {
            console.error("[DesignViewerController::loadAssociatedCase] Error loading associated case.", error);
            vm.associatedCase = null;
        } finally {
            $scope.$applyAsync();
        }
    };

    // The planned total of the phases with a duration (#1107).
    vm.plannedDurationText = function() {
        return plannedDesignDurationText(listedDesignPhases(vm.design));
    };

    vm.title = function() {
        return listedDesignTitle(vm.design);
    };

    vm.formatCaseLabel = function(caseItem) {
        if (!caseItem) {
            return "";
        }
        const hasAuthor = caseItem.authorFirstname || caseItem.authorLastname;
        if (hasAuthor) {
            return `${caseItem.title} (${caseItem.authorFirstname || ""} ${caseItem.authorLastname || ""})`.trim();
        }
        return caseItem.title;
    };

    vm.handleClaimTypologyView = function(view) {
        vm.claimTypology = view;
    };

    vm.goBack = function() {
        if ($window.history.length > 1) {
            $window.history.back();
            return;
        }

        $scope.navigateTo("/designs");
    };
    
    vm.handleLaunch = function() {
        $scope.navigateTo("/activities/new/" + vm.designId);
    };

    vm.handleEdit = function() {
        $scope.navigateTo("/designs/" + vm.designId + "/edit");
    };

    vm.designPublic = async function(design) {
        try {
            await DesignPublicationService.togglePublicVisibility(design);
        } catch (error) {
            console.error("[DesignViewerController::designPublic] Error changing design visibility.", error);
        } finally {
            $scope.$applyAsync();
        }
    };

    vm.init();
}
