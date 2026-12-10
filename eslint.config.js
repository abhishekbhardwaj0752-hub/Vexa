import firebaseRulesPlugin from "@firebase/eslint-plugin-security-rules";

export default [
  {
    ignores: ["dist/**/*", "node_modules/**/*", "python/**/*", "workspace/**/*"],
  },
  firebaseRulesPlugin.configs["flat/recommended"],
];
