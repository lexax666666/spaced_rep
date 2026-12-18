import globals from "globals";
import base from "@repo/eslint-config/base";

export default [
  ...base,
  // A built-in step type's js is stored as it is written and runs in the step
  // frame as a plain script in a browser. The frame calls its render by name.
  {
    files: ["built-in-step-types/**/*.js"],
    languageOptions: { sourceType: "script", globals: { ...globals.browser } },
    rules: {
      "no-unused-vars": ["error", { varsIgnorePattern: "^render$" }],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
];
