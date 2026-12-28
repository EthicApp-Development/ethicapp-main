// Signs the seeded teacher and students in once, through the auth API, and
// keeps each signed-in state for the tests (support/environment.js).
import { mkdir } from "node:fs/promises";
import { test as setup, request } from "@playwright/test";
import {
    AUTH_DIRECTORY, BASE_URL, STUDENTS, TEACHER, storageStatePath,
} from "../support/environment.js";
import { signIn } from "../support/sign-in.js";

for (const account of [TEACHER, ...STUDENTS]) {
    setup(`sign in ${account.username}`, async () => {
        await mkdir(AUTH_DIRECTORY, { recursive: true });
        const context = await request.newContext({ baseURL: BASE_URL });
        try {
            await signIn(context, account);
            await context.storageState({ path: storageStatePath(account) });
        } finally {
            await context.dispose();
        }
    });
}
