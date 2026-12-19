import tsParser from "@typescript-eslint/parser";
import reactHooks from "eslint-plugin-react-hooks";

// Only the checks that catch screen crashes TypeScript cannot see. `rules-of-hooks` fails the
// lint when a hook runs after an early return or inside a condition or loop: that changed the
// hook count between renders in PaySalaryDialog and crashed the Salaries screen in v1.1.0.
export default [
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      parser: tsParser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
    },
  },
];
