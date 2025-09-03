module.exports = {
  root: true,
  env: {
    browser: true,
    node: true,
    es2022: true,
  },
  parser: '@typescript-eslint/parser',
  plugins: ['@typescript-eslint'],
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
  ],
  ignorePatterns: ['dist/**', 'dist-electron/**', 'release/**', 'node_modules/**'],
  overrides: [
    {
      files: ['src/**/*.{ts,tsx,js,jsx}'],
      excludedFiles: ['src/lib/platform.ts'],
      rules: {
        'no-restricted-properties': [
          'warn',
          {
            object: 'process',
            property: 'platform',
            message:
              'Use platform helpers from src/lib/platform.ts (isMac/isWindows/getPlatformValue) instead of direct process.platform checks.',
          },
        ],
      },
    },
  ],
}