# Auth backend middleware

## CSRF protection

`csrfProtection.js` protects browser-initiated mutating requests by requiring a
session-bound token in `X-CSRF-Token`. The token is issued by
`GET /api/auth/csrf-token` and stored in the Express session.

CSRF applies to browser requests that automatically carry cookies. Internal
server-to-server requests should not use browser CSRF tokens. Instead,
`management-console` authenticates its internal calls to `auth-backend` with
`X-Internal-Service-Token`, and this service validates it against
`AUTH_INTERNAL_SERVICE_TOKEN`.

Routes that only `management-console` may call also require the token
outright, through `hasValidInternalServiceToken()`: creating an account
(`POST /api/auth/admin/users`, #1170) and setting a user's password
(`POST /api/auth/admin/users/:id/password`, #889) refuse a request without
it even when the session has role `S`, so a stolen administrator session
cannot use them from a browser.

Production deployments must set the same `AUTH_INTERNAL_SERVICE_TOKEN` value in
both `auth-backend` and `management-console`. The development fallback exists
only to keep local Docker Compose usable when the variable is not set.

## Session policy

`sessionPolicy.js` ends a signed-in session after its role's idle or absolute
timeout, or once the account's `session_version` has changed (a password
change or reset). It does not run on the public paths of
`PUBLIC_AUTH_API_PATHS` and `PUBLIC_AUTH_VIEW_PATHS`, so that a stale session
cannot block signing in or recovering a password.

A public route that trusts the session asks `hasLiveSignedInSession(req)`,
which applies the same checks without ending the session. `POST
/api/auth/forgot` uses it to skip reCAPTCHA when a signed-in user asks for a
reset of their own address (#1593, epic #1503): the session cookie is
SameSite=Lax, so another site cannot send that POST with the session, and the
CSRF check still applies.
