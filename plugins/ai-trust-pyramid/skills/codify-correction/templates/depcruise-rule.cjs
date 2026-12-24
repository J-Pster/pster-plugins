// depcruise-rule.cjs: dependency-cruiser rules that make a wrong import a failing check. Merge into .dependency-cruiser.cjs.
// Each rule needs a unique `name` (it becomes the rule id in the baseline) and a `comment` written as the instruction to
// follow: the comment is printed as the fix hint. Escape literal dots in paths (the regex `.` matches anything).
// Status of each option below against the dependency-cruiser docs: verify before relying on it (reachable semantics and the
// type-only dependency type are the usual surprises).
module.exports = {
  forbidden: [
    {
      // Plain boundary: one folder must never import another.
      name: 'no-ui-to-database',
      severity: 'error',
      comment: 'UI code must not import database code. Call a service in src/services/ instead; it owns data access.',
      from: { path: '^src/ui/' },
      to: { path: '^src/database/' },
    },
    {
      // Capture groups: a module may import only itself and the shared kernel (`$1` is the first capture of `from`).
      name: 'no-cross-module-imports',
      severity: 'error',
      comment: 'A module must not import another module. Go through the module public API in src/modules/<name>/index\.ts or move the shared code to src/shared/.',
      from: { path: '^src/modules/([^/]+)/' },
      to: { path: '^src/modules/([^/]+)/', pathNot: ['^src/modules/$1/', '^src/modules/[^/]+/index\.ts$'] },
    },
    {
      // Cycles, ignoring import type (type-only imports vanish at runtime and are not real cycles).
      name: 'no-circular',
      severity: 'error',
      comment: 'Break the cycle: extract the shared piece into a third module both sides import.',
      from: {},
      to: { circular: true, dependencyTypesNot: ['type-only'] },
    },
    {
      // Orphans: files nothing imports. `pathNot` lists files that are loaded by a runtime or a tool, never by import.
      name: 'no-orphans',
      severity: 'error',
      comment: 'Nothing imports this file. Delete it, or add it to pathNot below with the tool that loads it.',
      from: { orphan: true, pathNot: ['\.d\.ts$', '(^|/)\.[^/]+\.(js|cjs|mjs|json)$', '^src/main\.ts$', '\.(test|spec)\.ts$'] },
      to: {},
    },
    {
      // Reachability: code behind this entry point must not reach a forbidden module even indirectly.
      name: 'no-browser-to-server-secrets',
      severity: 'error',
      comment: 'Browser bundles must never reach server-only secrets, directly or through helpers. Move the shared helper out of src/server/.',
      from: { path: '^src/browser/' },
      to: { path: '^src/server/secrets/', reachable: true },
    },
    {
      // Allowlist shape: only these targets may be imported from the public layer, everything else is forbidden.
      name: 'public-layer-allowlist',
      severity: 'error',
      comment: 'The public layer may import only src/shared/ and src/public/. Add a port in src/shared/ if you need more.',
      from: { path: '^src/public/' },
      to: { pathNot: ['^src/shared/', '^src/public/', '^node_modules/', '^(fs|path|url)$'] },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    // Never pass --ignore-known: the ratchet baseline is the only allowance for existing violations.
  },
};
