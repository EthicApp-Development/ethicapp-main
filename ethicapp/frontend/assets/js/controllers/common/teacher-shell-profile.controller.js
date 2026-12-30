// The AngularJS shell's top bar profile link (backend/views/home.ejs): the
// teacher's name and the 64 px picture, read once from GET /users/profile
// through UserProfileService. The profile page itself is the React page at
// /teacher/profile since #1583; this is the part of its old controller the
// shell kept. The React shell reads the same fields (teacher-app
// src/shell/shellData.js).

export const DEFAULT_TOPBAR_AVATAR = "/assets/images/user-placeholder/avatar-placeholder-64.svg";

/** First and last name, else the account's name. */
export function shellDisplayName(profile) {
    const fullName = `${profile?.firstname || ""} ${profile?.lastname || ""}`.trim();
    return fullName || profile?.name || "";
}

/** The top bar's picture, with a token that changes on each page load. */
export function shellTopbarAvatar(profile, cacheToken) {
    const url = profile?.profile_image_topbar_path || DEFAULT_TOPBAR_AVATAR;
    const separator = url.includes("?") ? "&" : "?";
    return `${url}${separator}v=${cacheToken}`;
}

export function TeacherShellProfileController($scope, UserProfileService, now = Date.now) {
    const shell = this;
    const avatarCacheToken = now();

    shell.profile = null;
    shell.getDisplayName = () => shellDisplayName(shell.profile);
    shell.getTopbarAvatar = () => shellTopbarAvatar(shell.profile, avatarCacheToken);

    shell.loaded = UserProfileService.getProfile()
        .then((profile) => {
            shell.profile = profile;
        })
        .catch((error) => {
            console.error("Could not load the profile for the top bar:", error);
        })
        .finally(() => {
            if (!$scope.$$destroyed) {
                $scope.$applyAsync();
            }
        });
}
