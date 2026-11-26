// Configuration ESLint (format « flat », ESLint 10) : règles recommandées d'ESLint et de
// typescript-eslint, sans vérification de types (pas de parserOptions.project).
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    rules: {
      // Règles reprises de l'ancienne configuration (bloc eslintConfig de package.json).
      'no-magic-numbers': ['error', { ignore: [-1, 0, 1] }],
      complexity: 'error',
      'no-use-before-define': 'error',
      'no-async-promise-executor': 'warn',
      'no-console': ['error', { allow: ['debug', 'info', 'warn', 'error'] }],
      // Désactivée : `any` est utilisé environ 500 fois dans plus de 200 fichiers (l'ancienne
      // configuration ne la signalait qu'en avertissement, masqué par --quiet). La corriger
      // demanderait de retyper une grande partie du code.
      '@typescript-eslint/no-explicit-any': 'off',
      // Convention du code : paramètres et variables préfixés par « _ » volontairement inutilisés,
      // et erreurs capturées sans être lues (`catch (err) { return []; }`).
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
    },
  },
);
