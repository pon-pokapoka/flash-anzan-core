// @ts-check
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const hostClock = 'Take time from the host clock.';

export default defineConfig(
  { ignores: ['dist/', 'coverage/', 'node_modules/'] },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['eslint.config.js'] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'no-eval': 'error',
      'no-new-func': 'error',
    },
  },
  {
    // The core must stay deterministic and portable across JS engines.
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'The core must not depend on the DOM.' },
        { name: 'document', message: 'The core must not depend on the DOM.' },
        { name: 'process', message: 'The core must not depend on Node.' },
        { name: 'Intl', message: 'Locale-dependent output breaks determinism.' },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: hostClock },
        { selector: "CallExpression[callee.name='Date']", message: hostClock },
        {
          selector: "CallExpression[callee.property.name='toLocaleString']",
          message: 'Locale-dependent output breaks determinism.',
        },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Use the seeded Rng.' },
        { object: 'Date', property: 'now', message: hostClock },
        { object: 'performance', property: 'now', message: hostClock },
        ...['sin', 'cos', 'tan', 'exp', 'log', 'pow', 'atan2', 'cbrt', 'hypot'].map((property) => ({
          object: 'Math',
          property,
          message: 'Results may differ between engines; use exact arithmetic.',
        })),
      ],
    },
  },
  {
    files: ['eslint.config.js'],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
