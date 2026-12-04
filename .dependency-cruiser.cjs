/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Circular dependencies make state and bundling harder to reason about.',
      from: { path: '^src/' },
      to: { circular: true },
    },
    {
      name: 'core-must-not-depend-on-store-or-ui',
      severity: 'error',
      comment:
        'Core layers (auth, db, sync, types, utils) must stay decoupled from store and SolidJS UI.',
      from: { path: '^src/(auth|db|sync|types|utils)/' },
      to: { path: '^src/(store|ui)/' },
    },
    {
      name: 'base-types-must-not-depend-on-utils-or-services',
      severity: 'error',
      comment:
        'Base domain and sync contracts (src/types/domain.ts, src/types/sync.ts) must not depend upward on utils or service layers.',
      from: { path: '^src/types/(domain|sync)\\.ts$' },
      to: { path: '^src/(auth|db|sync|utils)/' },
    },
    {
      name: 'store-must-not-depend-on-ui',
      severity: 'error',
      comment: 'Store layer (src/store/) must stay decoupled from SolidJS UI components.',
      from: { path: '^src/store/' },
      to: { path: '^src/ui/' },
    },
    {
      name: 'ui-must-not-depend-on-core-services',
      severity: 'error',
      comment:
        'UI layer (src/ui/ and src/App.tsx) must go through src/store/ instead of importing auth, db, or sync directly.',
      from: { path: '^src/(ui/|App\\.tsx$)' },
      to: { path: '^src/(auth|db|sync)/' },
    },
    {
      name: 'ui-components-must-not-depend-on-store',
      severity: 'error',
      comment:
        'Presentation UI components (src/ui/) must stay decoupled from src/store/ and receive data/callbacks via props from App.tsx.',
      from: { path: '^src/ui/' },
      to: { path: '^src/store/' },
    },
    {
      name: 'not-to-dev-dep',
      severity: 'error',
      comment: 'Runtime source files must not import devDependencies.',
      from: { path: '^src/' },
      to: {
        dependencyTypes: ['npm-dev'],
      },
    },
  ],
  options: {
    doNotFollow: {
      path: 'node_modules',
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: 'tsconfig.json',
    },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
    },
  },
};
