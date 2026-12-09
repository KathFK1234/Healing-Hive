import js from "@eslint/js";
import globals from "globals";

// The server has no build step, so this is what catches a mistyped or unused
// name before the code path that holds it runs.
export default [
    js.configs.recommended,
    {
        files: ["**/*.js"],
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "module",
            globals: globals.node,
        },
        rules: {
            "no-unused-vars": ["error", { args: "none", ignoreRestSiblings: true, varsIgnorePattern: "^_" }],
        },
    },
];
