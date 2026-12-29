# frontend-shared

Frontend code that more than one EthicApp app uses (#1508, epic #1501): plain ES modules and React components, with their tests. `ethicapp-student/frontend` and the React teacher app (`ethicapp/teacher-app/`) use it.

The folder has no `package.json` and no `node_modules`. Each consuming app imports it through an alias, installs the packages it needs, and runs its tests.

## Layout

| Folder | Contents |
| --- | --- |
| `rich-text/` | `RichText.jsx`, which renders teacher-written text by content type; `richText.js`, the parser bound to markdown-it; `richTextElements.js`, the tree-to-elements mapping (#764, #766, #786). |
| `videos/` | `VideoFacade.jsx`, the YouTube facade; `videoFacade.js`, its pure helpers; `CaseVideosContext.jsx`, the case's video metadata by id (#786). |
| `case-material/` | `CaseDocumentViewer.jsx` and `caseDocument.js`, the rendered case pages with the protected PDF as fallback; `CaseMaterial.jsx` and `caseMaterial.js`, the case's videos and Google documents (#788, #794). |
| `i18n/` | `translator.js`, the catalog translator (`t(key, params)`, `{{ name }}` placeholders); `i18nContext.js`, the `{ locale, t }` context the components read; `locales.js`, the canonical locale rule (`es`, `es_*` → `es_CL`, else `en_US`) and the browser's preference under it; `catalogs.js`, catalog helpers (`mergeCatalogs`, `catalogText`, `placeholdersOf`); `componentCatalogs.js`, the shared components' own texts in both locales (#1509). |
| `api/` | `apiErrorKinds.js`, the kinds of failed API call (`expired`, `forbidden`, `unavailable`, `network`, `timeout`, `application`) that each app's own error classifier returns (#626, #1510). |
| `realtime/` | `realtimeConnectionMonitor.js`, which turns Socket.IO connection failures into a realtime issue after an HTTP session check, with the app's error classifier injected (#1510). |
| `tooling/` | `shared-config.mjs`, the aliases and peer dependencies; `node-test-aliases.mjs`, the same aliases for the Node test runner. |

Tests sit in `__tests__/` beside the code. Pure logic lives in `.js` modules, tested in `*.node-test.mjs` files that the Node test runner checks without a browser or a JSX transform; `ethicapp-student/frontend` runs them. Component rendering tests are `*.test.jsx` files, which the teacher app's Vitest suite runs with Testing Library on happy-dom (#1512, `TESTING.md` section 1.1).

## Aliases

| Alias | Folder |
| --- | --- |
| `@ethicapp/shared/...` | `frontend-shared/` |
| `@ethicapp/common/...` | `ethicapp/common/modules/` |

The rich text parser (`rich-text.js`) and the URL modules (`youtube-urls.js`, `google-document-urls.js`) stay in `ethicapp/common/modules/` because the backend and the AngularJS teacher app import them too. Shared code imports them through `@ethicapp/common`, and imports its own files with relative paths. `tooling/shared-config.mjs` defines both aliases once, as absolute paths computed from its own location.

## Package resolution

Shared files import `react` and `markdown-it`, but no `node_modules` sits above `frontend-shared/`, so a lookup that starts from a shared file finds nothing, or finds an unrelated copy at the repository root. Each tool is told to resolve those imports from the consuming app:

- **Vite.** `resolve.alias` maps the aliases, and `resolve.dedupe` lists the peer dependencies, so Vite resolves them from the app's root and the bundle holds one React. `server.fs.allow` adds both folders, so the dev server serves them and nothing else outside the app.
- **Node test runner.** The app's `npm test` loads a setup file with `node --import`, which calls `registerSharedAliases` from `tooling/node-test-aliases.mjs` with the app's `package.json`. Its `module.registerHooks` resolve hook maps the aliases, and resolves a bare import made from a shared file as if the app had made it. Node propagates `--import` to the processes that run each test file.

The tooling modules use the `.mjs` extension so that Node and Vite's config loader read them as ES modules where no `package.json` declares `"type": "module"`, as inside the image build stages.

## Peer dependencies

Each consuming app declares these in its `dependencies`:

| Package | Version |
| --- | --- |
| `markdown-it` | `^15.0.3` |
| `react` | `^19.2.4` |

`SHARED_PEER_DEPENDENCIES` in `tooling/shared-config.mjs` is the list the tooling and the checks read; change it together with this table. `sharedDependencyProblems(packageJson)` reports each package an app leaves out or declares with another major version or a lower minimum, and each app runs it on its own `package.json` in a test.

## What the components expect from the app

- **Translations.** `RichText` and `VideoFacade` read `t` from `I18nContext` (`i18n/i18nContext.js`), so the app provides that context with its own translator. `CaseDocumentViewer` and `CaseMaterial` take `t` as a prop. The keys they use are under `sessionDetail.`, and `i18n/componentCatalogs.js` holds their texts in `es_CL` and `en_US`; a test checks that every `sessionDetail.` key a shared file uses is there, and that it holds no other. An app whose catalogs lack them merges `COMPONENT_CATALOGS` under its own with `mergeCatalogs`, as the teacher app does (`ethicapp/teacher-app/src/i18n/catalogs.js`). The student app's catalogs still hold their own copy of these texts.
- **Video metadata.** `VideoFacade` reads durations and availability from `CaseVideosProvider` (`videos/CaseVideosContext.jsx`); outside a provider, no video has metadata.
- **Styles.** The components use Bootstrap 5 classes and the `rich-text`, `video-facade*`, `case-material*` and `case-document-*` classes, whose rules are still in `ethicapp-student/frontend/src/styles/student.css`. A second app needs those rules too, until they move here.

## Using it from an app

1. **Vite.** In `vite.config.js`, import `SHARED_ALIASES` and `SHARED_PEER_DEPENDENCIES` from `tooling/shared-config.mjs` with a relative path, and set `resolve.alias`, `resolve.dedupe` and `server.fs.allow` as `ethicapp-student/frontend/vite.config.js` does.
2. **Tests.** For the Node tests, add a setup file that calls `registerSharedAliases(new URL('../package.json', import.meta.url))`, as `ethicapp-student/frontend/test/register-shared-aliases.mjs` does. Load it with `node --import` in the `test` script, and add the shared tests to the glob: `"<relative path>/frontend-shared/**/*.node-test.mjs"`. For the component tests, extend the app's Vite config with Vitest, add `<relative path>/frontend-shared/**/*.test.{js,jsx}` to `test.include`, and list the testing packages in `resolve.dedupe`, as `ethicapp/teacher-app/vitest.config.js` does.
3. **Dependencies.** Declare the peer dependencies above, and add a test that asserts `sharedDependencyProblems(packageJson)` is empty, as `ethicapp-student/frontend/src/__tests__/sharedFrontendDependencies.node-test.mjs` does.
4. **Image.** The images build from the repository root. Keep the repository layout in the build stage, `COPY frontend-shared` to the same relative path, and copy only the modules of `ethicapp/common/modules/` that shared code imports, as `ethicapp-student/Dockerfile` does. The shared tests also read `canonical-schemas/rich-text`.
5. **Development container.** A dev container that mounts only the app's folder must also mount `frontend-shared/` and `ethicapp/common/modules/` at the same paths relative to the app.
