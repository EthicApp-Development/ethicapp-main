// ESLint configuration for `npm run lint-js`: the legacy `ethicapp` code, the
// React teacher app (`ethicapp/teacher-app/`) and the shared frontend code
// (`frontend-shared/`). The other React frontends have their own configuration
// next to their sources, or none yet.
import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";

// The React code this file lints (#1512, epic #1501). It follows the React
// frontends' style (two spaces, single quotes), not the legacy code's.
const REACT_SOURCES = [
    "ethicapp/teacher-app/**/*.{js,jsx,mjs}",
    "frontend-shared/**/*.{js,jsx,mjs}",
];

export default [
    {
        ignores: [
            "**/*.min.js",
            "ethicapp/frontend/assets/libs/*.js",
            "ethicapp/frontend/assets/js/assets-bundle.js",
            "**/*.ejs",
            "ethicapp/teacher-app/dist/**",
        ],
    },
    js.configs.recommended,
    {
        // `ethicapp/backend/ethicapp` is the server's entry script; it has no extension.
        files:           ["**/*.js", "ethicapp/backend/ethicapp"],
        ignores:         REACT_SOURCES,
        languageOptions: {
            ecmaVersion: "latest",
            sourceType:  "module",
            globals:     {
                ...globals.browser,
                ...globals.es2021,
                ...globals.node,
                ...globals.jquery,
                // Libraries under ethicapp/frontend/assets/libs, loaded with script tags.
                angular:          "writable", // angular.min.js
                rangy:            "writable", // rangy-core.min.js
                PDFJS:            "writable", // pdf.min.js
                TextLayerBuilder: "writable", // textlayerbuilder.js
                UAParser:         "writable", // ua-parser.min.js
                saveCsv:          "writable", // save-csv.min.js
            },
        },
        rules: {
            // The formatting rules below are deprecated in ESLint's core and still
            // shipped by ESLint 10. When a later version removes them, they are in
            // @stylistic/eslint-plugin under the same names.
            "quotes":  ["error", "double", { avoidEscape: true }],
            "indent":  ["error", 4],
            "max-len": ["warn", 100, {
                ignoreComments:         false, // doc comments should be correctly wrapped
                ignoreTrailingComments: true,  // tolerance for trailing inline comments
            }],
            "linebreak-style": ["error", "unix"],
            "semi":            ["error"],
            "no-extra-semi":   ["error"],
            "key-spacing":     ["error", { align: "value", beforeColon: false }],

            "no-duplicate-imports": ["error"],
            "no-redeclare":         ["warn"], // default: error
            "no-unused-vars":       ["warn"], // default: error
            "no-undef":             ["warn"], // default: error
            "no-useless-escape":    "off",
        },
    },
    {
        files: REACT_SOURCES,
        ...reactHooks.configs.flat.recommended,
    },
    {
        // Fast refresh in Vite's dev server keeps a component's state only
        // when its module exports nothing but components.
        files: ["ethicapp/teacher-app/src/**/*.jsx", "frontend-shared/**/*.jsx"],
        ignores: ["**/*.test.jsx"],
        ...reactRefresh.configs.vite,
    },
    {
        files:           REACT_SOURCES,
        languageOptions: {
            ecmaVersion:   "latest",
            sourceType:    "module",
            parserOptions: { ecmaFeatures: { jsx: true } },
            globals:       { ...globals.browser },
        },
        rules: {
            // The same deprecated core formatting rules as above, with the
            // React frontends' values.
            "quotes":          ["error", "single", { avoidEscape: true }],
            "indent":          ["error", 2, { SwitchCase: 1 }],
            "max-len":         ["warn", 120, { ignoreStrings: true, ignoreTemplateLiterals: true }],
            "linebreak-style": ["error", "unix"],
            "semi":            ["error"],
            "no-extra-semi":   ["error"],

            "no-duplicate-imports": ["error"],
        },
    },
    {
        // Configuration, build tooling and tests run in Node.
        files: [
            "ethicapp/teacher-app/*.config.js",
            "ethicapp/teacher-app/vite/**",
            "frontend-shared/tooling/**",
            "**/__tests__/**",
        ],
        languageOptions: {
            globals: { ...globals.node },
        },
    },
];
