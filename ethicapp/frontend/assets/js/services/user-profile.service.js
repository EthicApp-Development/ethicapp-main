// The teacher's profile, GET /users/profile, read once per page and cached:
// the shell's profile link (TeacherShellProfileController), the language at
// start (teacher-admin.mjs) and the cases pages read it. Saving the profile
// is the React profile page's since #1583.
let UserProfileService = function ($http) {
    const service = {
        profileCache: null,

        async getProfile(reload = false) {
            if (service.profileCache && !reload) {
                return service.profileCache;
            }

            const response = await $http.get("/users/profile");
            service.profileCache = response.data.data;
            return service.profileCache;
        },
    };

    return service;
};

export default UserProfileService;
