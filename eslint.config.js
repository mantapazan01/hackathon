// Линтер: правила-инварианты из tz/09-safety.md и tz/08-agent-core.md, раздел 5 (tz/12-testing.md, раздел 5).
// Срабатывание правил проверяет apps/gateway/test/lint.test.ts на заведомо нарушающих образцах.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** NFR-4: деньги и числа для текста форматирует только packages/shared/src/format.ts. */
const MONEY_FORMAT_BAN = [
  { selector: "CallExpression[callee.property.name='toFixed']", message: 'NFR-4: деньги и числа для текста форматирует только packages/shared/src/format.ts' },
  { selector: "CallExpression[callee.property.name='toLocaleString']", message: 'NFR-4: форматирование — только packages/shared/src/format.ts' },
  { selector: "NewExpression[callee.object.name='Intl'][callee.property.name='NumberFormat']", message: 'NFR-4: форматирование — только packages/shared/src/format.ts' },
];

/** INV-9: шлюз не регистрирует ключи устройств — строка signing-keys в шлюзе запрещена (кроме одного чтения в bank/demo.ts). */
const SIGNING_KEYS_BAN = [
  { selector: 'Literal[value=/signing-keys/]', message: 'INV-9: регистрация ключа — только клиент, напрямую в банке; шлюз читает ключи только через bank/demo.ts listSigningKeys' },
  { selector: 'TemplateElement[value.raw=/signing-keys/]', message: 'INV-9: регистрация ключа — только клиент, напрямую в банке; шлюз читает ключи только через bank/demo.ts listSigningKeys' },
];

/** INV-6, INV-10: оркестратор и всё, что строит ответ, в банк не пишет и сетевых вызовов мимо BankReadClient не делает. */
const WRITE_BAN = [
  { selector: "CallExpression[callee.name='fetch']", message: 'INV-6: сетевые вызовы — только через BankReadClient (GET); запись — только submit/Submitter.ts' },
  { selector: "Property[key.name='method'][value.value=/^(POST|PATCH|PUT|DELETE)$/]", message: 'INV-6: методы записи — только в submit/Submitter.ts' },
];

const READ_ONLY_IMPORTS = {
  patterns: [
    { group: ['**/submit/**', '**/Submitter', '**/Submitter.ts'], message: 'INV-6: запись в банк — только apps/gateway/src/submit/, вызывается из обработчика подтверждения (confirm/).' },
    { group: ['**/bank/http', '**/bank/http.ts'], importNames: ['bankFetch'], message: 'INV-6: оркестратору доступен только BankReadClient (bank/read.ts).' },
    { group: ['**/bank/demo', '**/bank/demo.ts'], message: 'INV-6/INV-9: служебные эндпоинты банка (токен, ключи, /__admin) — только app.ts и confirm/.' },
    { group: ['**/confirm/cards', '**/confirm/cards.ts'], importNames: ['signCard'], message: 'INV-6: подпись и отправка — только обработчик POST …/sign.' },
  ],
};

/** Модули шлюза, которым запрещена запись в банк. */
const READ_ONLY_DIRS = ['orchestrator', 'nlu', 'rules', 'render', 'explain', 'forecast', 'status', 'shell'].map((d) => `apps/gateway/src/${d}/**`);

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.expo/**',
      '**/web-build/**',
      'models/**',
      '.venv/**',
      '.venv-speech/**',
      'var/**',
      'design/**',
      'data/**',
      'tools/models/**',
      'tools/design-diff/**',
      'apps/mobile/android/**',
      'apps/mobile/ios/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser }, ecmaVersion: 2023, sourceType: 'module' },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-unused-expressions': 'off',
      '@typescript-eslint/no-require-imports': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-control-regex': 'off',
      'no-misleading-character-class': 'off',
      'no-useless-escape': 'off',
      'no-cond-assign': 'off',
    },
  },
  // NFR-4 — весь продукт
  {
    files: ['apps/mobile/src/**', 'apps/mobile/app/**', 'packages/shared/src/**', 'apps/console/src/**'],
    ignores: ['packages/shared/src/format.ts', 'packages/shared/src/money.ts'],
    rules: { 'no-restricted-syntax': ['error', ...MONEY_FORMAT_BAN] },
  },
  // Шлюз целиком: NFR-4 + INV-9
  {
    files: ['apps/gateway/src/**'],
    rules: { 'no-restricted-syntax': ['error', ...MONEY_FORMAT_BAN, ...SIGNING_KEYS_BAN] },
  },
  // Модули только чтения: NFR-4 + INV-9 + INV-6 (fetch, методы записи, импорты записи)
  {
    files: READ_ONLY_DIRS,
    rules: {
      'no-restricted-syntax': ['error', ...MONEY_FORMAT_BAN, ...SIGNING_KEYS_BAN, ...WRITE_BAN],
      'no-restricted-imports': ['error', READ_ONLY_IMPORTS],
    },
  },
  // Клиент банка на чтение: только GET
  {
    files: ['apps/gateway/src/bank/read.ts'],
    rules: { 'no-restricted-syntax': ['error', ...MONEY_FORMAT_BAN, ...SIGNING_KEYS_BAN, WRITE_BAN[1]] },
  },
  // INV-2: подпись на клиенте — только confirmAndSign(); пара ключей — только keys.ts
  {
    files: ['apps/mobile/**'],
    ignores: ['apps/mobile/src/confirm/confirmAndSign.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...MONEY_FORMAT_BAN,
        { selector: "MemberExpression[property.name='detached']", message: 'INV-2: подпись — только src/confirm/confirmAndSign.ts' },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: '@app/shared', importNames: ['signDocHash'], message: 'INV-2: подпись вызывается в одном месте клиента — src/confirm/confirmAndSign.ts' },
            { name: 'tweetnacl', message: 'INV-2: криптография клиента — только src/keys/keys.ts (пара ключей) и confirmAndSign.ts (подпись через @app/shared)' },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/mobile/src/keys/keys.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: '@app/shared', importNames: ['signDocHash'], message: 'INV-2: подпись — только confirmAndSign.ts' }] }],
    },
  },
  {
    files: ['test/**', '**/test/**', 'tools/**', 'eslint.config.js', 'apps/console/vite.config.ts'],
    rules: { 'no-restricted-syntax': 'off', 'no-restricted-imports': 'off', '@typescript-eslint/no-unused-vars': 'off', 'no-irregular-whitespace': 'off' },
  },
);
