// Where the suite runs and who it signs in as. The defaults are the local
// Compose stack behind NGINX and the public development seed
// (auth-backend/scripts/seed-users.js); E2E_* variables override them.
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const BASE_URL = process.env.E2E_BASE_URL || "http://localhost";

// Signed-in browser states, written by the setup project and git-ignored.
export const AUTH_DIRECTORY = path.join(packageDirectory, ".auth");

export const TEACHER = {
    key:      "teacher",
    username: process.env.E2E_TEACHER_USERNAME || "profesor@test",
    password: process.env.E2E_TEACHER_PASSWORD || "profesor123!!",
};

// A team phase of the suite's design groups three participants, so three
// students join each activity and form one group.
export const STUDENTS = [1, 2, 3].map(number => ({
    key:      `student${number}`,
    username: process.env[`E2E_STUDENT${number}_USERNAME`] || `alumno${number}@test`,
    password: process.env[`E2E_STUDENT${number}_PASSWORD`] || "alumno123!!",
}));

// Tests that make the stack send real mail run only with E2E_SEND_MAIL=1:
// auth-backend mails through the stack's SMTP settings (`SMTP_*` in
// `.env.shared`), and the development Compose file has no mail sink.
export const SEND_MAIL = process.env.E2E_SEND_MAIL === "1";

export function storageStatePath(account) {
    return path.join(AUTH_DIRECTORY, `${account.key}.json`);
}
