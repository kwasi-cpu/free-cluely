const globals = require('globals')
const tsParser = require('@typescript-eslint/parser')
const reactHooks = require('eslint-plugin-react-hooks')

module.exports = [
  { ignores: ['dist/**', 'dist-electron/**', 'release/**', 'node_modules/**'] },
  {
    files: ['src/**/*.{ts,tsx,js,jsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      parser: tsParser,
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      'no-restricted-properties': [
        'warn',
        {
          object: 'process',
          property: 'platform',
          message:
            'Use platform helpers from src/lib/platform.ts (isMac/isWindows/getPlatformValue) instead of direct process.platform checks in renderer code.',
        },
      ],
    },
  },
  {
    files: ['src/lib/platform.ts'],
    rules: {
      'no-restricted-properties': 'off',
    },
  },
]