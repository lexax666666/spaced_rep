import globals from "globals";
import base from "@repo/eslint-config/base";

export default [
  ...base,
  // The views run in the host's iframe, and the step frame's code in a frame
  // inside a view, not in Node.
  { files: ["views/**", "src/step-frame/**"], languageOptions: { globals: { ...globals.browser } } },
];
