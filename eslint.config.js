// ESLint configuration for the whole repository (`npm run lint-js`, #1651).
// It lints every JavaScript source but build output, vendored and minified
// files, in two styles:
//   - the legacy style (four spaces, double quotes, aligned values): the
//     `ethicapp` backend and `ethicapp/common`, `e2e/`,
//     `external-mock-service/` and the root's own tooling (this file and the
//     tests of `nginx/` and `canonical-schemas/`);
//   - the current style (two spaces, single quotes): the React frontends,
//     `frontend-shared/`, and the `auth-backend`, `ethicapp-student` and
//     `management-console` servers.
// The formatting rules come from @stylistic/eslint-plugin, which carries the
// ones ESLint's core deprecated. Each kind of code gets its runtime's globals
// in a block below.
import js from "@eslint/js";
import stylistic from "@stylistic/eslint-plugin";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";

// `ethicapp/backend/ethicapp` is the server's entry script; it has no extension.
const ALL_SOURCES = ["**/*.{js,jsx,mjs,cjs}", "ethicapp/backend/ethicapp"];

const CURRENT_STYLE_AREAS = [
    "ethicapp/teacher-app/**",
    "frontend-shared/**",
    "auth-backend/**",
    "ethicapp-student/**",
    "management-console/**",
];

// The React frontends and the frontend code they share. Their sources run in
// the browser; their tooling and tests also get Node's globals further below.
const FRONTEND_AREAS = [
    "ethicapp/teacher-app/**",
    "auth-backend/frontend/**",
    "ethicapp-student/frontend/**",
    "management-console/frontend/**",
    "frontend-shared/**",
];

// Browser scripts outside the React frontends.
const OTHER_BROWSER_SOURCES = ["auth-backend/public/**"];

// Configuration, build tooling and tests, which run in Node wherever they are.
const NODE_TOOLING_AND_TESTS = [
    "**/vite.config.js",
    "**/vitest.config.js",
    "**/vite/**",
    "frontend-shared/tooling/**",
    "**/__tests__/**",
    "**/test/**",
    "**/*.node-test.mjs",
    "**/*.integration-test.mjs",
    "**/*.test.{js,jsx}",
];

export default [
    {
        ignores: [
            // Build output and reports.
            "**/dist/**",
            "**/public/app/**",
            "**/coverage/**",
            "**/playwright-report/**",
            "**/test-results/**",
            // Vendored and minified files.
            "**/*.min.js",
            "ethicapp/teacher-app/src/assets/fontawesome/**",
            // The AngularJS frontend was removed (#904); older checkouts can
            // still hold its untracked files and dependencies.
            "ethicapp/frontend/**",
        ],
    },
    {
        files: ALL_SOURCES,
        ...js.configs.recommended,
    },
    {
        files:           ALL_SOURCES,
        plugins:         { "@stylistic": stylistic },
        languageOptions: {
            ecmaVersion: "latest",
            sourceType:  "module",
            globals:     { ...globals.es2021 },
        },
        rules: {
            "@stylistic/linebreak-style": ["error", "unix"],
            "@stylistic/semi":            ["error"],
            "@stylistic/no-extra-semi":   ["error"],

            "no-duplicate-imports": ["error"],
        },
    },
    {
        files:   ALL_SOURCES,
        ignores: CURRENT_STYLE_AREAS,
        rules:   {
            "@stylistic/quotes":  ["error", "double", { avoidEscape: true }],
            "@stylistic/indent":  ["error", 4, { SwitchCase: 0 }],
            "@stylistic/max-len": ["warn", 100, {
                ignoreComments:         false, // doc comments should be correctly wrapped
                ignoreTrailingComments: true,  // tolerance for trailing inline comments
            }],
            "@stylistic/key-spacing": ["error", { align: "value", beforeColon: false }],

            "no-redeclare":      ["warn"], // default: error
            "no-unused-vars":    ["warn"], // default: error
            "no-undef":          ["warn"], // default: error
            "no-useless-escape": "off",
        },
    },
    {
        files: CURRENT_STYLE_AREAS,
        rules: {
            "@stylistic/quotes":  ["error", "single", { avoidEscape: true }],
            "@stylistic/indent":  ["error", 2, { SwitchCase: 1 }],
            "@stylistic/max-len": ["warn", 120, { ignoreStrings: true, ignoreTemplateLiterals: true }],
        },
    },
    {
        // Servers, scripts and the end-to-end tests run in Node.
        files:           ALL_SOURCES,
        ignores:         [...FRONTEND_AREAS, ...OTHER_BROWSER_SOURCES, "ethicapp/common/**"],
        languageOptions: {
            globals: { ...globals.node },
        },
    },
    {
        // The shared modules run in the backend and in the browser, where the
        // React apps import them, so they get only the globals both have.
        files:           ["ethicapp/common/**"],
        languageOptions: {
            globals: { ...globals["shared-node-browser"] },
        },
    },
    {
        // The callbacks the end-to-end tests pass to Playwright's
        // `page.evaluate` run in the browser page.
        files:           ["e2e/**"],
        languageOptions: {
            globals: { ...globals.browser },
        },
    },
    {
        files:           [...FRONTEND_AREAS, ...OTHER_BROWSER_SOURCES],
        languageOptions: {
            parserOptions: { ecmaFeatures: { jsx: true } },
            globals:       { ...globals.browser },
        },
    },
    {
        files:           NODE_TOOLING_AND_TESTS,
        languageOptions: {
            globals: { ...globals.node },
        },
    },
    {
        files: FRONTEND_AREAS,
        ...reactHooks.configs.flat.recommended,
    },
    {
        // Fast refresh in Vite's dev server keeps a component's state only
        // when its module exports nothing but components.
        files: [
            "ethicapp/teacher-app/src/**/*.jsx",
            "auth-backend/frontend/src/**/*.jsx",
            "ethicapp-student/frontend/src/**/*.jsx",
            "management-console/frontend/src/**/*.jsx",
            "frontend-shared/**/*.jsx",
        ],
        ignores: ["**/*.test.jsx"],
        ...reactRefresh.configs.vite,
    },
    {
        files: FRONTEND_AREAS,
        rules: {
            // React 19 ignores defaultProps on function components (#997).
            "no-restricted-syntax": [
                "error",
                {
                    selector: "AssignmentExpression > MemberExpression.left[property.name='defaultProps']",
                    message:  "React 19 ignores defaultProps on function components; "
                        + "use default parameters instead.",
                },
            ],
        },
    },
];
