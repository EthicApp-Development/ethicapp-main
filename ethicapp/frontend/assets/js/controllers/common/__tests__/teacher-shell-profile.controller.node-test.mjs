// The AngularJS shell's profile link (#1583): what remains of the old
// ProfileController once the profile page moved to React. It reads the
// profile once and gives the top bar the name and the picture. AngularJS
// services are fakes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
    DEFAULT_TOPBAR_AVATAR,
    TeacherShellProfileController,
    shellDisplayName,
    shellTopbarAvatar,
} from "../teacher-shell-profile.controller.js";

const home = readFileSync(
    new URL("../../../../../../backend/views/home.ejs", import.meta.url), "utf8");

function createShell(getProfile) {
    const scope = { applies: 0, $$destroyed: false, $applyAsync() { this.applies += 1; } };
    const shell = {};
    TeacherShellProfileController.call(shell, scope, { getProfile }, () => 42);
    return { shell, scope };
}

describe("TeacherShellProfileController", () => {
    it("shows the profile's name and picture once it loads", async () => {
        const { shell, scope } = createShell(async () => ({
            firstname: "Ana", lastname: "Pérez", name: "apz",
            profile_image_topbar_path: "/uploads/user-profiles/7/user-7-topbar-64.jpg",
        }));
        assert.equal(shell.getDisplayName(), "");
        assert.equal(shell.getTopbarAvatar(), `${DEFAULT_TOPBAR_AVATAR}?v=42`);

        await shell.loaded;
        assert.equal(shell.getDisplayName(), "Ana Pérez");
        assert.equal(shell.getTopbarAvatar(), "/uploads/user-profiles/7/user-7-topbar-64.jpg?v=42");
        assert.equal(scope.applies, 1);
    });

    it("keeps the placeholder when the profile cannot be read", async () => {
        const originalError = console.error;
        console.error = () => {};
        try {
            const { shell } = createShell(async () => {
                throw new Error("down");
            });
            await shell.loaded;
            assert.equal(shell.getDisplayName(), "");
            assert.equal(shell.getTopbarAvatar(), `${DEFAULT_TOPBAR_AVATAR}?v=42`);
        } finally {
            console.error = originalError;
        }
    });
});

describe("the shell's name and picture", () => {
    it("prefer the first and last name, else the account's name", () => {
        assert.equal(shellDisplayName({ firstname: "Ana", lastname: "", name: "apz" }), "Ana");
        assert.equal(shellDisplayName({ firstname: " ", lastname: "", name: "apz" }), "apz");
        assert.equal(shellDisplayName(null), "");
    });

    it("add the page's token to the picture", () => {
        assert.equal(shellTopbarAvatar({ profile_image_topbar_path: "/a.jpg?x=1" }, 5), "/a.jpg?x=1&v=5");
    });
});

describe("home.ejs", () => {
    it("wraps the shell in the shell's profile controller and links the React profile", () => {
        assert.match(home, /ng-controller="TeacherShellProfileController as shell"/);
        assert.doesNotMatch(home, /ProfileController as vm/);
        assert.match(home, /<a href="\/teacher\/profile" class="teacher-profile-link">/);
        assert.match(home, /shell\.getTopbarAvatar\(\)/);
        assert.match(home, /shell\.getDisplayName\(\)/);
        assert.doesNotMatch(home, /#!\/profile/);
    });
});
