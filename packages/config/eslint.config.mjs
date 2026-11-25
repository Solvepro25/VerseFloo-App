// Shared flat ESLint config for every VerseFloo app and package.
import { FlatCompat } from '@eslint/eslintrc';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const compat = new FlatCompat({ baseDirectory: path.dirname(fileURLToPath(import.meta.url)) });

/** @param {{ next?: boolean }} [opts] */
export function config(opts = {}) {
  return [
    { ignores: ['.next/**', 'node_modules/**', 'next-env.d.ts', 'public/sw.js'] },
    ...compat.extends(...(opts.next === false ? ['next/typescript'] : ['next/core-web-vitals', 'next/typescript'])),
    {
      rules: {
        '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
        'no-restricted-syntax': [
          'error',
          {
            selector: "Literal[value=/wordalive/i]",
            message: 'Old brand name. Use brand values from @versefloo/config.',
          },
        ],
      },
    },
  ];
}

export default config({ next: false });
