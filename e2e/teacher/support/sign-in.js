// The development sign-in recipe through the auth API: a CSRF token, the
// login, then the acceptance of every text the account has not accepted yet
// (privacy notice, sign-up notice). The request context keeps the session
// cookie, so its storage state signs a browser in.

async function csrfToken(request) {
    const response = await request.get("/api/auth/csrf-token");
    await expectOk(response, "GET /api/auth/csrf-token");
    const { csrfToken: token } = await response.json();
    return token;
}

async function expectOk(response, label) {
    if (!response.ok()) {
        throw new Error(`${label} answered ${response.status()}: ${await response.text()}`);
    }
}

async function acceptPendingTexts(request, token) {
    const step = await request.get("/api/auth/text-acceptance");
    await expectOk(step, "GET /api/auth/text-acceptance");
    const { documents } = await step.json();

    for (const document of documents) {
        const accepted = await request.post("/api/auth/text-acceptance", {
            headers: { "X-CSRF-Token": token },
            data:    {
                document_key:     document.documentKey,
                locale:           document.locale,
                version_id:       document.id,
                source:           document.source,
                bundled_sha256:   document.bundledSha256,
                bundled_revision: document.bundledRevision,
            },
        });
        await expectOk(accepted, `POST /api/auth/text-acceptance (${document.documentKey})`);
        const body = await accepted.json();
        if (body.completed) {
            return;
        }
    }

    // Nothing was pending, or the last acceptance did not finish the step:
    // an empty acceptance completes it.
    const completed = await request.post("/api/auth/text-acceptance", {
        headers: { "X-CSRF-Token": token },
        data:    {},
    });
    await expectOk(completed, "POST /api/auth/text-acceptance");
    const body = await completed.json();
    if (!body.completed) {
        throw new Error(`Texts still pending after sign-in: ${JSON.stringify(body.documents)}`);
    }
}

/**
 * Signs `account` in on `request`, an APIRequestContext with the suite's
 * base URL.
 */
export async function signIn(request, account) {
    const token = await csrfToken(request);
    const login = await request.post("/api/auth/login", {
        headers: { "X-CSRF-Token": token },
        data:    { username: account.username, password: account.password },
    });
    await expectOk(login, `POST /api/auth/login (${account.username})`);
    const body = await login.json();
    if (body.acceptanceRequired) {
        await acceptPendingTexts(request, token);
    }
}
