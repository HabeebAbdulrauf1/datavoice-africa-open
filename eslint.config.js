import tseslint from 'typescript-eslint';

export default tseslint.config(
  { files: ['**/*.ts'] },
  tseslint.configs.recommended,
  {
    files: ['web/**/*.js'],
    languageOptions: {
      globals: Object.fromEntries([
        'document', 'location', 'history', 'fetch', 'AbortSignal', 'sessionStorage',
        'navigator', 'crypto', 'window', 'indexedDB', 'URL', 'URLSearchParams',
      ].map(name => [name, 'readonly'])),
    },
    rules: { 'no-undef': 'error', 'no-unused-vars': 'error' },
  },
);
