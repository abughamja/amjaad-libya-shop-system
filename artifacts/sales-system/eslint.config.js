import tsParser from "@typescript-eslint/parser";
import reactHooks from "eslint-plugin-react-hooks";

// Only the checks that catch screen crashes and page reloads TypeScript cannot see. `rules-of-hooks` fails the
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
      // Enter in a form without onSubmit reloads the page: that emptied the POS cart up to v1.1.3.
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXOpeningElement[name.name='form']:not(:has(> JSXAttribute[name.name='onSubmit']))",
          message: "Give this <form> an onSubmit (at least preventDefault): otherwise Enter reloads the page.",
        },
      ],
    },
  },
];
