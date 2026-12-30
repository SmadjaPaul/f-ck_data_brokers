import ts from 'typescript-eslint';

export default ts.config(
  { ignores: ['dist', 'node_modules', 'statique', 'reports', '.stryker-tmp'] },
  ...ts.configs.recommendedTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: { allowDefaultProject: ['eslint.config.js'] } } },
    rules: { '@typescript-eslint/no-non-null-assertion': 'off', '@typescript-eslint/require-await': 'off', '@typescript-eslint/switch-exhaustiveness-check': 'error' },
  },
  // Les secrets de messagerie et les processus enfants restent chacun dans leur coin.
  { files: ['src/**'], rules: { 'no-restricted-imports': ['error', { paths: ['child_process', 'node:child_process'] }] } },
  { files: ['tests/**'], rules: { '@typescript-eslint/no-floating-promises': 'error' } },
);
