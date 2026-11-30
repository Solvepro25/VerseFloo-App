import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**', '.data/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': ['error', { allow: ['error'] }],
      'no-restricted-syntax': [
        'error',
        { selector: "Literal[value=/[Ww]ord[Aa]live/]", message: 'Use VerseFloo branding (src/config/branding.ts).' },
      ],
    },
  },
  { files: ['src/cli/**', 'prisma/**', 'tests/**'], rules: { 'no-console': 'off' } },
);
