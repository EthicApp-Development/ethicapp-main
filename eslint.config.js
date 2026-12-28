// ESLint configuration for the legacy `ethicapp` code (`npm run lint-js`).
// The React frontends have their own configuration next to their sources.
import js from "@eslint/js";
import globals from "globals";

export default [
    {
        ignores: [
            "**/*.min.js",
            "ethicapp/frontend/assets/libs/*.js",
            "ethicapp/frontend/assets/js/assets-bundle.js",
            "**/*.ejs",
            // The React teacher app follows the React frontends' style (#1507);
            // its lint configuration comes with #1512.
            "ethicapp/teacher-app/**",
        ],
    },
    js.configs.recommended,
    {
        // `ethicapp/backend/ethicapp` is the server's entry script; it has no extension.
        files:           ["**/*.js", "ethicapp/backend/ethicapp"],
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
];
