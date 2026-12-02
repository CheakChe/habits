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
