// Handles a single design currently being worked on.
let DesignStateService = ($rootScope, $http) => {
    const service = {
        designObj: {},
        designId: 0,
        setDesign(designId, designObj) {
            service.designId = designId;
            service.designObj = designObj;
            service.notifySubscribers();
        },
        resetDesign() {
            service.designId = 0,
            service.designObj = null;
            service.notifySubscribers();
        },
        getDesignObj() {
            return service.designObj;
        },
        getDesignId() {
            return service.designId;
        },
        notifySubscribers: function() {
            $rootScope.$broadcast('workingDesignChanged', 
                { designId: service.designId, designObj: service.designObj } );
        }  
    };

    return service;
};

export { DesignStateService };
