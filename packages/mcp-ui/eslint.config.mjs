import globals from "globals";
import base from "@repo/eslint-config/base";

export default [
  ...base,
  // The views run in the host's iframe, not in Node.
  { files: ["views/**"], languageOptions: { globals: { ...globals.browser } } },
];
