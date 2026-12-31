# AGENTS Guide for `ethicapp-main`

This file defines working expectations for humans and coding agents operating in this repository.

## 1) Repository layout and important directories

This repository is a multi-project workspace. Important areas:

- `ethicapp/`: legacy EthicApp application (AngularJS 1.8 + Express).
  - Its AngularJS app (`GET /home`) serves teachers only the cases pages, until epic #1504 ports them.
  - `ethicapp/teacher-app/`: the React teacher frontend (Vite + React 19 (JS) + React Router + Bootstrap 5 and Sass, epic #1501), which replaces the AngularJS pages route by route; it serves teachers the home (`/teacher/`, where sign-in lands), the activity dashboard (epic #1502), the designs area (epic #1505), and the Activities page, an activity's reports page, the launch wizard and the profile (epic #1503). The `ethicapp` image builds it and the backend serves it under `/teacher/`; in development the `ethicapp` container runs its Vite dev server (port 5176) behind NGINX.
  - Serves the backend API, Socket.IO namespaces and protected uploads that `ethicapp-student` uses; it no longer has a student UI of its own.
  - Has no administration UI; `management-console` handles administration. ethicapp only keeps the server side of the console's teacher impersonation, under `/api/admin/impersonation/`, the console's AI Additions catalog read and connection test, under `/api/admin/ai-services/` (see `EXTERNAL.md`), and the count and finishing of a teacher's open activities before the teacher is forgotten, under `/api/admin/users/:id/` (`controllers/admin/teacher-activities.js`). These are reached over the internal network only, except the impersonation stop endpoint, which is served at the edge for the "back to management console" button: it ends the impersonation and returns to `/mng/users`.
- `auth-backend/`: authentication app/service (login, logout, sign-up, password recovery, password change).
  - Owns the password strength rule (`services/password-policy.js`), published read-only at `GET /api/auth/password-policy` for the frontends' checklists.
  - Sign-up (`POST /api/auth/register`) and password recovery (`POST /api/auth/forgot`) check reCAPTCHA. `POST /api/auth/forgot` skips the check only when a signed-in user asks for a reset of their own address, the teacher profile's "change password" (#1593); the CSRF check and the generic answer stay.
  - `POST /api/auth/admin/users` (an administrator creates a student or teacher account, active and confirmed, and auth-backend sends a welcome email without the password, #1170) and `POST /api/auth/admin/users/:id/password` (an administrator sets a student's or teacher's password, #889) are internal: they require the internal service token and a role `S` session, only `management-console` calls them, and NGINX answers 404 for `/api/auth/admin/users` and everything under it at the edge in any letter case.
- `ethicapp-student/`: new student-focused application under active development (Vite + React 19 (JS) + Express).
  - Its frontend imports shared code through the `@ethicapp/shared` (`frontend-shared/`) and `@ethicapp/common` (`ethicapp/common/modules/`) aliases, in `vite.config.js` and in its `npm test` setup (`test/register-shared-aliases.mjs`).
- `frontend-shared/`: frontend code that more than one app uses (rich text, the rich text editor, the video facade, the case document viewer and material, the translator, the API error kinds and the realtime connection monitor), with its tests. It has no package of its own: each consuming app aliases it, installs the packages it needs (`markdown-it`, `react`, and the `prosemirror-*` packages for the rich text editor) and runs its tests. Its `README.md` explains how an app adopts it. The AngularJS teacher bundle imports nothing from it since its designs editor was removed (#1561).
- `management-console/`: super-admin management application for single-tenant operations (React + Vite + Bootstrap 5 frontend, Express backend, PostgreSQL access, and i18n aligned with `auth-backend`).
  - Base path is `/mng` (by design, avoid predictable `/admin` paths).
  - Uses auth proxy headers (`X-User-Id`, `X-User-Role`) and requires role `S`.
  - Includes user administration workflows (list/filter/pagination, account detail/edit, password reset trigger, and professor impersonation trigger).
  - Includes the installation texts pages under `/mng/texts` (#1249): list, Markdown editor with live preview, publication and return to the bundled text (both behind the step-up confirmation and recorded in `admin_audit_events` with the document, locale and version, V49, never the text), and version history.
- `nginx/`: NGINX configuration for development and production environments.
- `database/`: Flyway PostgreSQL migrations and related seed assets shared by all applications.
- `canonical-schemas/`: JSON Schemas for portable EthicApp objects, including legacy activity designs and canonical rendered case-document representations.
- `e2e/`: browser test suites, run against the Compose stack and never by an image build. `e2e/teacher/` is the teacher app's Playwright suite: smoke tests and characterization tests of the activity dashboard and the designs area (`TESTING.md`, section 1.3).
- `scripts/`: deployment and environment automation scripts. Many are exposed from root `package.json` scripts.

> Note: some directories may appear with repository-specific names (for example `dev-ops/`, `web-nginx/`, or `postgres-db/`) depending on branch/history. Prefer existing on-disk names when implementing changes.

## 2) How to run the project

- Preferred local development flow: **Docker Compose**.
- PostgreSQL runs from the official `postgres:18` image; Flyway runs as a short-lived Compose service to apply migrations before application services start.
- Backend apps are expected to run with **nodemon** in development.
- Frontend apps for `auth-backend` and `ethicapp-student` are expected to run with **Vite**. So is the teacher app, `ethicapp/teacher-app`, whose dev server the `ethicapp` container's entrypoint starts on port 5176; NGINX proxies `/teacher/` to it with the WebSocket upgrade for HMR.
- The PDF render worker runs as the `ethicapp-pdf-worker` Compose service using the same `ethicapp` image with `ETHICAPP_PROCESS_ROLE=pdf-render-worker`.

Typical development start:

```bash
docker compose down --remove-orphans
docker compose up --build --detach
```

Database migration commands:

```bash
npm run db:migrate
npm run db:info
npm run db:validate
```

## 3) Build, test, and lint commands

Common build command for service images:

```bash
docker compose build
```

Some service image builds run backend tests as part of their Dockerfile stages. In particular:

- `docker compose build ethicapp` runs `npm test` in `ethicapp/backend`, runs the teacher app's component tests and builds it (`npm test`, then `npm run build`, in `ethicapp/teacher-app`), before building the final image.
- `docker compose build auth-backend` runs `npm test` in `auth-backend` before building the final image.
- `docker compose build management-console` runs `npm test` in `management-console/backend` before building the final image.
- `docker compose build ethicapp-student` runs `npm test` in `ethicapp-student/frontend` and in `ethicapp-student/backend` before building the final image.

Focused backend test commands:

```bash
cd ethicapp/backend && npm test
cd auth-backend && npm test
cd management-console/backend && npm test
cd ethicapp-student/backend && npm test
cd ethicapp-student/frontend && npm test
```

The React teacher app's component tests use Vitest with Testing Library on happy-dom (`ethicapp/teacher-app/vitest.config.js`, `TESTING.md` section 1.1), and also run the `*.test.{js,jsx}` tests of `frontend-shared/`, the rich text editor's among them. The `ethicapp` image build runs them:

```bash
cd ethicapp/teacher-app && npm test
```

The legacy teacher frontend has its own `node:test` suite for helpers, services and component controllers, run with fakes and no browser. The `ethicapp` image build does not run it:

```bash
cd ethicapp/frontend && npm test
```

The teacher browser suite (Playwright, `e2e/teacher/`) runs against a running Compose stack, in `es_CL` and `en_US`. No image build runs it (`TESTING.md`, section 1.3):

```bash
npm --prefix e2e/teacher ci
npm run test:e2e:teacher
```

Common repository-level commands (run from repository root when available):

```bash
npm run lint-js
npm run lint-js:react
npm run lint-html
npm run lint-css
npm run lint-sql
npm run fix-js
npm run fix-css
npm run fix-sql
```

`npm run lint-js` lints the legacy `ethicapp` code, `e2e/`, the React teacher app and `frontend-shared/` with the root `eslint.config.js`. The React folders have their own block in it: JSX, the React hooks rules, the fast refresh rule, and the React frontends' style (two spaces, single quotes). `npm run lint-js:react` lints only those two folders, which is the check to run when changing them while the legacy code still has lint errors of its own.

If a subproject has its own scripts, run its local build/test/lint commands from that subproject directory.

When adding or changing backend behavior in `ethicapp/`, `auth-backend/`, or `management-console/`, prefer adding focused Node test coverage under the local backend test conventions (`*.node-test.mjs`). Keep tests deterministic, avoid depending on local-only config files, and make them safe to run both on the host and inside Docker build stages. The full repository testing policy lives in `TESTING.md`.

Testing strategy:

- Lightweight guardrail tests (`*.node-test.mjs`) are the current automated baseline. They should use mocks, fakes, injected services, or in-memory Express apps rather than real PostgreSQL/Redis/SMTP/external HTTP dependencies. These are the tests allowed to run during Docker image builds.
- Integrated regression tests with real PostgreSQL are a planned second layer for development and CI. When introduced, keep them out of Dockerfile image construction and run them through an explicit command such as `npm run test:integration`, a dedicated Compose test file, or a test-container style harness.
- Database-dependent behavior should eventually be covered by integration tests that validate schema compatibility, constraints, transactions, migrations/seeds, and cross-service flows. Until that layer exists for the touched area, document manual Docker Compose verification and residual risk in the PR.

Database migration conventions:

- Versioned migrations live in `database/migrations/` and must use Flyway names such as `V8__add_example_table.sql`.
- Do not add PostgreSQL entrypoint initialization scripts or a custom database image for schema changes.
- Flyway stores applied migration state in `flyway_schema_history`; existing versioned migrations should not be edited after they are shared or deployed. Add a new versioned migration instead.
- In this branch, pre-production migrations have been squashed intentionally. Once Flyway-managed migrations are deployed, preserve migration history forward.
- The Compose `flyway` service is expected to run, apply pending migrations, and exit successfully before app services start.

## 4) Engineering conventions and PR expectations

Given the mix of legacy code, prototype-quality code, and AI-assisted development, contributors should:

- Keep code clean, cohesive, and readable.
- Maintain clear separation of concerns and low coupling.
- Prefer factoring and refactoring opportunistically when safe.
- Favor evolutionary development (small, verifiable increments).
- Keep PRs focused and reviewable.
- In PR descriptions, include:
  - context/problem,
  - what changed,
  - risks/limitations,
  - verification steps.

### Epics and sub-issues

Work that spans several PRs is tracked as an epic with sub-issues. Epics #687 and #760 are the reference examples.

The epic:

- **Title and labels.** `[Epic] <goal>`, labeled `epic` plus the kind of work (for example `enhancement`).
- **Body sections:**
  - Goal;
  - Current state, with file and line references;
  - Scope;
  - Out of scope;
  - Decisions, dated, which close the open questions;
  - Open questions, while any remain;
  - Deployment: migrations, environment variables, `ethicapp-deployment` sync;
  - Context;
  - Sub-issues.
- **Sub-issues section:**
  - a checklist grouped by area, one line per sub-issue;
  - each line gives the issue, its saga number and what it depends on, by saga number. For example: `- [ ] #763 (03/08): ... Depends on 02.`;
  - when a sub-issue is done, its line is checked and records the PR that closed it (`#729 (06/15, via #747)`).

Each sub-issue:

- **Title.** It carries the saga number in the suggested order: `[Epic <epic number> · <NN>/<total>] <title>`, for example `[Epic 760 · 03/08] Carry text content types into activity phases and student payloads`. An item added later gets a letter suffix (`04b`), so existing numbers stay stable.
- **Body.** It starts with `Parent epic: #<epic number>`, followed by these sections:
  - Summary;
  - Current state;
  - Proposed approach;
  - Acceptance criteria;
  - Dependencies;
  - Notes, optional.
- **Linking.** It is linked to the epic as a GitHub sub-issue, in addition to the checklist.

A PR that implements a sub-issue:

- **Title.** It carries the same saga prefix as its sub-issue: `[Epic <epic number> · <NN>/<total>] <title>`, for example `[Epic 760 · 03/08] Carry text content types into activity phases and student payloads`.
- **Body.** It starts with `Part of epic #<epic number>. Closes #<sub-issue number>.`, followed by the PR description sections above.

Issues are written in English. A PR merged into a branch other than the default branch does not close its issue automatically. Close the issue by hand, with a comment naming the PR and the merge commit, and check its line in the epic.

## 5) Constraints and do-not rules

- **Do not** introduce dependencies with known security risks or dependencies that are obsolete.
- All new JavaScript dependencies must support **ES Modules**.
- Avoid adding new CommonJS code in new development.
- Avoid legacy JavaScript patterns in new modules.
- All newly implemented code (identifiers, comments, and user-facing technical labels) must be written in English.
- Minimize architectural and code anti-patterns, especially:
  - oversized monolithic components,
  - low-cohesion modules,
  - unnecessary coupling.

## 6) Definition of done and verification

A change is considered done when:

1. The implementation satisfies requirements.
2. Relevant endpoints and helper/business logic pass basic usage scenarios.
3. Applicable build/lint/test commands pass for the touched scope.
4. Manual verification steps are documented (and executed when possible).
5. No new security or dependency-policy violations are introduced.

Minimum verification checklist:

- Build succeeds for modified services/apps.
- Docker image builds pass for services whose Dockerfiles include test stages.
- Lint succeeds for modified languages/components.
- Focused tests pass for modified backend behavior.
- Core endpoint flows and helper logic paths are validated with basic cases.
- Case-document rendering changes validate the worker/job contract, protected upload authorization for rendered images/manifests, and frontend fallback behavior when rendered images are not ready.
- Any known limitations are explicitly documented in the PR.

## 7) Production deployment and environment contract

Production-oriented changes must stay aligned with the repository-owned deployment contract:

- The canonical environment-variable contract lives in `deploy/env.contract.yml`.
- When adding, removing, or renaming environment variables, update:
  - `deploy/env.contract.yml`,
  - relevant `.env.example` files,
  - deployment notes in `INSTALL.md` or `deploy/README.md` when operator behavior changes.
- Deployment repositories should consume `deploy/env.contract.yml` from the same git tag as the images they deploy. Do not redefine the production variable catalog only in a deployment repository.
- Image publishing to GitHub Container Registry uses `npm run publish:ghcr`; keep image names, tags, and release documentation aligned with `INSTALL.md`.
- `VITE_*` variables are public frontend variables. Production images must stay environment-neutral; service entrypoints emit those values into frontend `runtime-config.js` files at container startup. Do not treat `VITE_*` variables as secrets.
- The PDF render worker is production-relevant. Keep `PDF_RENDER_*` defaults aligned across `deploy/env.contract.yml`, `ethicapp/.env.example`, `docker-compose.yml`, and deployment notes when changing rendering behavior.
- Rendered case-document images and manifests must stay in protected uploads storage and be served through authorization-aware application endpoints. Do not expose them through public static NGINX mounts.
- Production Redis topology is role-specific:
  - `REDIS_APP_*` is the application Redis: Express session storage used by `ethicapp`, `auth-backend` and `ethicapp-student`, one-way domain events between services (`canonical-schemas/events/`), and other application state that must not be evicted as cache. Never route application logic through `REDIS_CACHE_*`. Its eviction policy is `volatile-ttl`, so any new key type must state whether it carries a TTL.
  - `REDIS_CACHE_*` is for database-derived cache entries used by legacy `ethicapp`.
  - Production deployments must provide distinct Redis service DNS names, normally `redis-app` and `redis-cache`.
  - Development may map both roles to the same Redis service in the root local-development Compose file.
  - Keep Redis memory defaults and eviction policies in sync across `.env.example`, `deploy/env.contract.yml`, and `INSTALL.md`.
- Do not add generic `REDIS_HOST`, `REDIS_PORT`, or `REDIS_URL` production fallbacks; prefer role-specific Redis variables.

### Releases

A release is four things with one name:
- an annotated git tag `vYYYY.MM.DD`, with `.1`, `.2` for later releases on
  the same day;
- its entry in `CHANGELOG.md`;
- a GitHub Release with the same text;
- the GHCR images published under the same tag.

Use the `ethicapp-release` skills:
- `/ethicapp-release:cut-release` opens the release pull request, then tags
  and creates the GitHub Release once it is merged;
- `/ethicapp-release:publish-images` builds and pushes the images;
- `/ethicapp-release:pin-deployment` runs in `ethicapp-deployment`.

Rules:
- The `CHANGELOG.md` entry is written when the release is cut, in the release
  pull request. Feature pull requests do not edit `CHANGELOG.md`.
- Tags are never moved, deleted or republished. A fix after tagging is a
  `.N` release.
- `scripts/ghcr-build-push.sh` refuses a release-shaped tag (`vYYYY.MM.DD...`)
  unless that git tag points at `HEAD` and the working tree is clean. Build
  releases from `git worktree add --detach <dir> <tag>`.
- Images carry `org.opencontainers.image.version` (the tag) and
  `org.opencontainers.image.revision` (the commit). The source code holds no
  version string: `docker inspect` on a running container tells which
  release it is (#111).

History: until `v2026.10.25`, tags ending in `-esa` were built from the
`external-services-architecture` branch. GHCR also holds two misnamed tags
that have no git tag: `v2026.06.03-eas` and `v2027.06.27-esa`.
`CHANGELOG.md` explains both.

Images, the `--service` names, and the paths each image is built from. A
release is partial when only some of these changed, and then it publishes only
those images.

| `--service` | GHCR package | Built from |
| --- | --- | --- |
| `ethicapp` | `ethicapp` | `ethicapp/`, `frontend-shared/`, `canonical-schemas/`, `database/seeds/`, `external-mock-service/student-result.js` |
| `auth-backend` | `ethicapp-auth-backend` | `auth-backend/` |
| `ethicapp-student` | `ethicapp-student` | `ethicapp-student/`, `frontend-shared/`, the `ethicapp/common/modules/` files it imports |
| `management-console` | `ethicapp-management-console` | `management-console/` |
| `nginx` | `ethicapp-nginx` | `nginx/` |
| `db-migrations` | `ethicapp-db-migrations` | `database/` (`database/migrations/`) |
| `external-mock-service` | `ethicapp-external-mock-service` | `external-mock-service/` (development and staging mocks) |

Migrations live in `database/migrations/`. The environment contract is
`deploy/env.contract.yml`.

## 8) Legacy EthicApp routing conventions (important)

For the legacy app inside `ethicapp/`, keep backend and frontend routing concerns separated and colocated:

- Backend Express bootstrapping and route registration live in `ethicapp/backend/app.js`.
- Backend route handlers/controllers live in `ethicapp/backend/controllers/`.
- Server-rendered EJS views live in `ethicapp/backend/views/`. `GET /home` (`controllers/teacher-home.js`, role `P`) renders `home.ejs` inside `layouts/teacher-app.ejs`; it is the only page that boots AngularJS. Since epic #1503 its routes are the cases pages (`#!/cases`, `#!/cases/new`, `#!/cases/:id`, `#!/cases/:id/edit`) and the error pages; every other hash route redirects to the React app.
- The teacher app is a single AngularJS module, `TeacherApp`:
  - `ethicapp/frontend/assets/js/modules/teacher/teacher-admin.mjs` registers every controller, service, directive, component and filter, and configures `$translate`;
  - `ethicapp/frontend/assets/js/modules/teacher/teacher-routes.js` holds the ngRoute hash routes (`#!/...`); each route names a template, and the template declares its controller with `ng-controller`.
- Legacy teacher AngularJS code is under `ethicapp/frontend/assets/js/`:
  - `controllers/teacher/` (and `controllers/common/` for the shell);
  - `services/`;
  - `directives/` and `components/`;
  - `helpers/`, plain ES modules with no AngularJS dependency, where most testable logic lives.
- Legacy teacher HTML templates live in `ethicapp/frontend/assets/static/views/teacher/`: route templates at the top level, and component, directive and `ng-include` partials in `fragments/`. They are fetched at runtime, not bundled.
- `ethicapp/scripts/build-frontend-assets.sh` (and `watch-frontend-assets.sh` in development) bundles the JavaScript with esbuild into `assets/js/dist/` and compiles the Sass; `dist/` is not committed.

The React teacher app (`ethicapp/teacher-app/`, epic #1501) sits beside the AngularJS app and shares its session:

- `GET /teacher/` and every path below it (`controllers/teacher-app.js`, mounted from `app.js` behind `requireLegacyAuth`) serve the Vite build in `teacher-app/dist/`:
  - role `P` only; any other role is redirected to `/`, where `/home` sends it, and a request without a session goes to sign-in, as for `/home`;
  - `index.html` for every client route, never cached (`no-store`), and 404 for a missing file (a path under `assets/` or whose last segment has a dot);
  - long-lived, immutable caching for the hashed files under `assets/`.
- Its sources are `src/main.jsx`, `src/App.jsx` and the router in `src/router/`, with `base: '/teacher/'` in `vite.config.js`. It loads the shared logo, favicons and font from `nginx/static` at their root paths, which NGINX serves; Vite's dev server prefixes the paths of `index.html` with `/teacher/`, and both NGINX configurations serve them there too, as for `/student/` and `/mng/`; `vite/nginx-static-assets.js` is the SPAs' shared plugin (#999), a byte-identical copy.
- In production, `/teacher/` reaches `ethicapp` through NGINX's general location, so it needs no production NGINX change. In development, `nginx/conf.d/dev.conf` proxies `/teacher/` to the Vite dev server on `ethicapp:5176`, behind the same session check as `/home`; the dev server does not check the role.
- API calls go through `src/api/`: `teacherApi` (`teacherApi.js`, built by `createApiClient` in `apiClient.js`, on `fetch`) sends what the AngularJS `$http` sends (the session cookie, `$http`'s Accept header, JSON bodies) and rejects with an `ApiError` (`apiError.js`) carrying the shared kind (`frontend-shared/api/apiErrorKinds.js`), the status, the body's `code` (for example `PHASE_CHANGED`) and the request id. A 401, or an HTML page delivered to an API call, outside the auth endpoints, starts the page's session expiry flow (`sessionExpiry.js`), as `services/session-expiry.service.js` does: `SessionExpiredNotice` (keys `session_expired_notice`, `session_expired_sign_in_now`), then one redirect to a plain `/auth/login` after 2.5 s (#666, #678).
- Real time goes through `src/realtime/`: one socket per page on `/teacher` (`teacherRealtime.js`, opened on first use, authenticated by the session cookie as the AngularJS `SocketService`), and hooks scoped to a component's lifetime (`hooks.js`): `useTeacherSocketEvent`, `useTeacherRoom` (rooms held by count and joined again after each reconnect), `useTeacherSocketReconnect` and `useTeacherConnectionState`, whose issue comes from the shared connection monitor (`frontend-shared/realtime/`). Room and event names are in `teacherSocketEvents.js`; `backend/sockets/teacher.socket.js` documents the payloads.
- Every route is drawn inside the teacher shell (`src/shell/`, #1511), the layout route of `src/router/index.jsx`:
  - `TeacherShell.jsx` copies the AngularJS shell (`home.ejs`, `custom.css`; `teacher-shell.scss` keeps the same class names, sizes and breakpoints, so a change to one belongs in the other while both exist): the top bar (brand to the home, `/teacher/`, profile link with the display name to the React profile page, logout), the "back to management console" form that posts to `/api/admin/impersonation/stop` while an administrator impersonates the teacher, the sidebar, and `SessionExpiredNotice`, rendered once for the page. The toggle switches the sidebar to icons only on wide screens and slides it in on narrow ones, as in AngularJS; a route can start with icons only through `handle: { sidebarCollapsed: true }` (the design editor, `docs/design/design-editor/README.md`, decision 5). Icons are the AngularJS app's Font Awesome, bundled through the `@ethicapp/teacher-fontawesome` alias.
  - Its data comes from `GET /users/profile` and `GET /users/session` (`backend/controllers/users/teacher-session.js`, role `P`: `{ role, impersonating }`, where `impersonating` is `isAdministratorImpersonation` of `helpers/auth-helper.js`, the condition `home.ejs` uses), read once per page through `teacherApi` (`shellData.js`), so an expired session starts the expiry flow. The i18n provider takes the locale from the same profile request. The profile page hands a saved profile back through `publishProfile`, and the top bar shows the new name and picture (#1583).
  - The navigation map (`navigation.js`) gives each section its current home: `angularRoute`, reached by a full navigation to `/home#!<route>`, until the section is ported, then `reactRoute`, linked through the router. Home (#1584, the index route, where sign-in lands), Designs (#1561), Activities (#1579, with the activity dashboard and its reports page below it) and Launch Activity (#1581) are ported, and so is the profile (#1583); Cases is still in AngularJS. A section's `reactPages` are the React routes inside it on which the sidebar marks it while its own page is still in AngularJS; no section needs them today.
  - Porting a route: set the section's `reactRoute` in the map, and add `{ angularRoute, reactRoute }` to `REACT_ROUTE_REDIRECTS` in `ethicapp/frontend/assets/js/helpers/react-route-redirects.js`. `teacher-routes.js` registers those entries after its own routes, so the AngularJS route then sends `/home#!<route>` to the React URL with `location.replace`, parameters and query included, and bookmarks, links in emails and the AngularJS sidebar keep working.
  - The AngularJS sidebar links every ported section straight to its React URL, and Cases to `#!/cases`. Its development-only "React preview" entry duplicated Home and was removed in #1585.
- The activity dashboard is React (epic #1502): the route `/teacher/activities/:id`, with its code under `src/dashboard/` (`state/` for the data and live state, `page/`, `bar/`, `rail/`, `responses/`, `selection/`, `itemViews/`, `detail/`, `tabs/` and `corrections/`). The AngularJS dashboard was removed in #1535:
  - `/home#!/activities/:id` redirects to it through `REACT_ROUTE_REDIRECTS`, so old links and bookmarks keep working;
  - the pages that open a dashboard (the launch wizard, the rows of the Activities page and the home) are React, and link to it through `src/activities/model/activityLinks.js`;
  - the bar's "Activity reports" leads to the React reports page through the router;
  - the plain modules only the dashboard uses live beside its components. The `@ethicapp/teacher-helpers` alias (`vite.config.js`, the `teacher-app-test` stage of `ethicapp/Dockerfile`) still imports the AngularJS helpers that the cases pages share with it, and `composing-signal.js`, `item-corrections.js` and `takeout-import.js`, whose `node:test` suites check them against the backend's modules.
- An activity's reports page is React (#1580, epic #1503): the route `/teacher/activities/:id/reports`, with its code under `src/activities/reports/` (`src/activities/README.md`). It only opens the server's report URLs (`GET /activity/:id/full_report`, `GET /activity/:id/chat_transcript`), so the files are the ones the AngularJS page gave. The AngularJS page was removed in #1580: `/home#!/activities/:id/reports` redirects to it through `REACT_ROUTE_REDIRECTS`, and the rows of the React Activities page and home link to it.
- The designs area is React (epic #1505): the library `/teacher/designs`, the create page `/teacher/designs/new`, the viewer `/teacher/designs/:id` and the editor `/teacher/designs/:id/edit`, with their code, the API client and the editor's document model under `src/designs/` (its `README.md`). The AngularJS designs pages were removed in #1561:
  - `/home#!/designs`, `/home#!/designs/new`, `/home#!/designs/:id` and `/home#!/designs/:id/edit` redirect to them through `REACT_ROUTE_REDIRECTS`, query included;
  - the AngularJS pages that link into the area (the sidebar, the cases page and case view, "New design with this case") go straight to the React URLs, through `newDesignUrl` and `designViewerUrl` in `react-route-redirects.js`; `designsLibraryUrl` builds the Takeout import summary's links (`takeout-import.js`, which the React profile reads);
  - links from the React app go through `src/designs/designLinks.js`;
  - the helpers only the React app uses live beside its code (#1561, #1585); those the cases pages share with it stay under `@ethicapp/teacher-helpers`.
- The launch wizard is React (#1581, epic #1503): `/teacher/activities/new` and `/teacher/activities/new/:designId`, with its code under `src/activities/launch/` (`src/activities/README.md`). `/home#!/activities/new[/:designId]` redirects there through `REACT_ROUTE_REDIRECTS`, query included, and the AngularJS sidebar links straight to it. Its own helpers live beside it (`launchAiServices.js`, `launchTimeMode.js`, moved in #1585); it reads `launch-design-list.js`, whose `normalizeSearchText` the cases pages use, and the helpers it builds on (`listed-design.js`, `phase-duration.js`, `service-configuration-summary.js`) through `@ethicapp/teacher-helpers`.
- The profile page is React (#1583, epic #1503): `/teacher/profile`, with the takeout export and import sections (#1582), its code under `src/profile/` (its `README.md`). It saves the name, gender, language and picture without reCAPTCHA (`POST /users/profile` no longer asks a signed-in teacher for a token), switches the app's language to the saved one and refreshes the shell's top bar. `/home#!/profile` redirects there through `REACT_ROUTE_REDIRECTS`, and both shells' profile links go straight to it. The AngularJS page, its takeout components and `TakeoutService` were removed; the AngularJS shell keeps its top bar's name and picture in `controllers/common/teacher-shell-profile.controller.js`.
- The home is React (#1584, epic #1503): `/teacher/`, where sign-in lands, with its code under `src/home/` (its `README.md`). `/home#!/` and a bare `/home` redirect there through `REACT_ROUTE_REDIRECTS`, and the AngularJS shell's brand and Home link go straight to it. The AngularJS home was removed in #1584; what the removed pages left behind (helpers, services, translation keys, CSS rules and the frontend's unused dependencies) was removed in #1585.
- Development-only pages are registered in `src/router/index.jsx` only when `import.meta.env.DEV`, so the production build leaves them out: `/teacher/dev/realtime` (`src/dev/RealtimeDevPage.jsx`) shows the socket's state, joins session and group rooms, lists the last events and checks the session through the API client; `/teacher/dev/activity/:id` (`src/dev/ActivityStateDevPage.jsx`) shows an activity's dashboard state as it follows the activity. `/teacher/dev/rich-text` (`src/dev/RichTextEditorDevPage.jsx`) drives the shared rich text editor with a made-up case's videos and shows the Markdown it reports (#1550). `/teacher/dev/cases/:id/analyses` (`src/dev/CaseAnalysesDevPage.jsx`) shows a case's analysis tabs until the React case view mounts them (#1605). `/teacher/dev/case-editor` (`src/dev/CaseEditorDevPage.jsx`) draws the case form's sections, with `?caseId=` to edit a case and `&locked=1` to show it locked, until the create and edit pages mount them (#1607).
- `dist/` and `node_modules/` are not committed. `cd ethicapp/teacher-app && npm ci && npm run build` builds it on the host.
- Component tests sit in `__tests__/` beside the code, named `*.test.js` or `*.test.jsx`, and run with `npm test` (Vitest, `TESTING.md` section 1.1); the `teacher-app-test` stage of `ethicapp/Dockerfile` runs them before the build.

When adding teacher-facing features in legacy EthicApp:

1. Register API routes via controller modules imported and mounted from `ethicapp/backend/app.js`.
2. Expose AngularJS services for API communication in `ethicapp/frontend/assets/js/services/`.
3. Wire controllers/services in `teacher-admin.mjs`, and add new pages to `teacher-routes.js`.
4. Add/update teacher navigation entry points in `ethicapp/backend/views/home.ejs`.
5. When adding or modifying UI text in legacy EthicApp AngularJS views, add/update the corresponding translation keys in `ethicapp/frontend/assets/locales/` and use `{{'key'|translate}}` in templates instead of hardcoded strings.
6. For role-based authorization in legacy backend endpoints, prefer `requireRole` from `ethicapp/backend/helpers/auth-helper.js`; it accepts either a single role (`"P"`) or an array (for example `["P", "A"]`) for professor/student shared access.
7. For teacher view actions, prefer Bootstrap 3 small default buttons (`btn btn-default btn-sm`) unless the action semantics require another contextual style.

### Case documents and rendered representations

- Uploaded case PDFs are registered through `ethical_cases.pdf_path` and protected by `ethicapp/backend/controllers/protected-uploads.js`.
- PDF conversion jobs live in `pdf_render_jobs`; the worker implementation is `ethicapp/backend/workers/pdf-render-worker.js`.
- The worker converts PDFs into raw text, ordered PNG page images, and a manifest compatible with `canonical-schemas/case-document-representation-v1.schema.json`.
- Teacher and student UIs should prefer rendered images when available and fall back to the protected PDF while rendering is pending, failed, or not yet available.
- Access rules for rendered pages and manifests must mirror legitimate case access: owners, authorized teachers/admins, shared designs, activity owners, and participating students.

## 9) Translation and i18n policy (auth-backend + management-console + ethicapp)

Use this policy for all new i18n-related changes in this repository.

### Locale policy (canonical rule)

- Supported locales are:
  - `es_CL`
  - `en_US`
- Locale normalization rule:
  - If browser/request locale is `es_*` (or `es`), normalize to `es_CL`.
  - Otherwise, normalize to `en_US`.
- In other words: Spanish is used **only** when the client explicitly prefers Spanish; every other locale falls back to English.

### `auth-backend` i18n implementation

- Frontend (`auth-backend/frontend/`):
  - Uses a lightweight i18n provider (`src/app/providers.jsx`) exposed through `useI18n()`.
  - Locale detection/normalization lives in `src/i18n/languages.js`.
  - Translation catalogs live in `src/i18n/locales/` and are registered in `src/i18n/translations.js`.
  - New UI text must use translation keys via `t(...)`, not hardcoded strings.
- Legal/static content:
  - Privacy and terms are maintained as locale-specific markdown under `src/content/legal/`.
  - Rendering is done through reusable legal/markdown components in `src/components/common/`.
  - The bundled texts must hold for any installation: they name no institution and state no installation fact. What varies comes from `GET /api/auth/institution` as template values: `{{name}}` is replaced, and `{{#if name}}`, `{{else}}`, `{{/if}}`, each alone on its line, keep or drop lines (`src/utils/legalTemplate.js`, tested against the bundled files).
  - An installation can replace each text per locale from the management console (epic #1245, table `institution_text_versions`, V48). `GET /api/auth/texts/:documentKey/:locale` returns the effective text (`privacy`, `terms`, `cookie-notice`, `sign-up-notice`), with the deciding row's `id` and `version`; the frontend shows the installation's text, or the bundled file when there is none or the request fails (`src/utils/effectiveText.js`). The sign-up notice is a bundled file too (`src/content/notices/sign-up/`).
  - Acceptance (#1250, table `user_text_acceptances`, V50). Sign-up records the version of the privacy policy, the terms of use and the sign-up notice the form showed, in the transaction that creates the account. A sign-in whose account is not up to date for the privacy policy or the sign-up notice in its preferred locale (`services/text-acceptance-rules.js`) stops at `/auth/accept-texts` without a signed-in user in its session (`services/sign-in-session.js`, `routes/text-acceptance.routes.js`): the edge session check answers 401 until the last text is accepted, and declining signs out. Accounts with no acceptance, such as those an administrator creates, are asked at their first sign-in. A version is the `institution_text_versions` row that decided the text, or none; for the bundled text, the acceptance also records the file's acceptance revision and SHA-256. Who must accept again is decided in one place, V50's `text_acceptance_is_current()`: an account is up to date when its latest acceptance is at or after the latest change that requires acceptance, which is a publication or return marked so in the console (`requires_acceptance`, minor changes ask nobody) or a bundled revision raised while the bundled text applies.
  - Bundled texts carry an acceptance revision per document and locale in `src/content/acceptance-revisions.json`, with the hash of each file. After editing a bundled file, update its stored hash (`acceptance-revisions.node-test.mjs` fails until you do), and raise its revision only if users must accept the text again: every account of an installation that uses the bundled text is then asked at its next sign-in. Never record an acceptance whose version the page did not know (`fallback`).
  - Every text is rendered by `src/utils/legalMarkdown.js` and `legalMarkdownElements.js`: a CommonMark subset parsed with markdown-it (headings, lists, emphasis, line breaks, `https` and `mailto:` links; links to site paths for bundled texts only), never as HTML. Template values are escaped before they go into a bundled text, and an installation's text is shown as written, without the template step. The management console (#1249) previews and edits installation texts with byte-identical copies of both files, of `legalTemplate.js` and of the bundled Markdown files (`management-console/frontend/src/utils/` and `src/content/`), which `src/utils/__tests__/legalCopies.test.js` compares with these: after changing any of them here, copy it there. The console's editor starts from the bundled text filled once with the values of `GET /api/auth/institution`, escaped the same way; links to site paths become absolute `https` addresses of the auth frontend when the console is served over https, and are otherwise left for the administrator to replace.
- Backend (`auth-backend/routes/auth.routes.js`):
  - API messages must be localized (no hardcoded single-language responses).
  - Request locale must be inferred/normalized from `preferred_locale` and/or browser headers (`Accept-Language`) using the canonical policy.
- Email templates:
  - Keep locale-specific templates under `auth-backend/views/emails/` (for example `*.es_CL.ejs`, `*.en_US.ejs`).
  - `auth-backend/services/mail.service.js` is responsible for locale resolution and selecting subject/template by locale.

### `management-console` i18n implementation

- Frontend (`management-console/frontend/`):
  - Uses a lightweight i18n provider pattern compatible with `auth-backend`.
  - Locale detection/normalization follows canonical rule (`es_*` => `es_CL`, else `en_US`).
  - Translation catalogs live under `src/i18n/locales/`.
  - New UI text must use translation keys (no hardcoded strings in components/pages).
- Backend (`management-console/backend/`):
  - Error and response messages exposed to users should be localizable as the project evolves.
  - Security-sensitive workflows (for example admin confirmation and impersonation flows) must keep user-facing messages consistent with selected locale.

### `ethicapp` i18n implementation

- Legacy teacher AngularJS app starts from browser preferences (`$translateProvider.determinePreferredLanguage()`, fallback `en_US`), then switches to the profile's `preferred_locale` once it loads (`run` block in `teacher-admin.mjs`).
- User locale persistence uses `preferred_locale` at database level (not legacy `lang`).
- When reading/updating user locale in backend controllers/helpers, use `preferred_locale` and apply the same normalization rule (`es_*` => `es_CL`, else `en_US`).
- The React teacher app (`ethicapp/teacher-app/`, #1509) reads the same catalogs as AngularJS: `src/i18n/catalogs.js` bundles `ethicapp/frontend/assets/locales/{es_CL,en_US}.json` at build time through the `@ethicapp/teacher-locales` alias, so those files stay the single source of truth for both frontends. Keys are flat, without dots, and use `{{name}}` placeholders.
  - `TeacherI18nProvider` (`src/i18n/TeacherI18nProvider.jsx`, mounted in `src/App.jsx`) starts from the browser's preference under the canonical rule (`frontend-shared/i18n/locales.js`), then switches to the profile's `preferred_locale` once `GET /users/profile` answers. The profile read is the `loadProfileLocale` prop (default `fetchProfileLocale`, `src/i18n/profileLocale.js`).
  - Components call `useTranslation()` (`src/i18n/useTranslation.js`) for `{ locale, t, setLocale }`; it is the same context the shared components read with `useI18n`. `setLocale(locale)` calls the `persistLocale` prop first, when given, and switches once it resolves; without it, the switch applies to the React page only. The locale is saved only with the profile form (`POST /users/profile`, with the other profile fields), so the React profile page saves it and then calls `setLocale` (#1583).
  - The shell passes the profile read of `src/shell/shellData.js` as `loadProfileLocale`, and no `persistLocale`: neither shell has a language switcher, and a teacher changes the language on the React profile page, which both apps then read from `preferred_locale`.
  - Each locale also holds the shared components' texts (`sessionDetail.`, `frontend-shared/i18n/componentCatalogs.js`), and a key missing from `es_CL` shows its `en_US` text, as angular-translate's `fallbackLanguage` does.
  - React renders translations as text. A key whose value holds HTML needs a React form (for example, separate keys around an element) before a React page uses it; the catalog key test fails on markup in a key the app uses.
  - `src/i18n/__tests__/catalogKeys.test.js` checks that every key passed to `t` as a literal in `src/` has a text in both catalogs, with the same placeholders. A key built at run time is not found by that scan and needs its own test.

### Translation change checklist

When adding/changing translatable features:

1. Add/update keys in both `es_CL` and `en_US`.
2. Replace hardcoded user-facing strings with translation keys.
3. Ensure API/email/user-flow messages are localized as applicable.
4. Ensure locale inference/normalization follows the canonical rule above.
5. If DB locale defaults or schema are touched, keep naming as `preferred_locale` and defaults aligned with the policy.

## Agent Skills

`.claude/settings.json` registers the `ethicapp-agent-skills` marketplace
(`EthicApp-Development/ethicapp-agent-skills`, public) and enables the
`ethicapp-security` and `ethicapp-release` plugins for anyone who clones and trusts this repository.
Use `/ethicapp-security:dependency-vulnerabilities` for dependency
vulnerability audits and fixes; the skill defers to this file for repository
facts.
Use the `ethicapp-release` skills for releases (see "Releases" above).
