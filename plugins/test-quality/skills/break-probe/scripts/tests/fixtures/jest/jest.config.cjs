// Jest 30 + ts-jest fixture config. BP_TS_JEST points at ts-jest (absolute path); the cache stays in the copy.
// BP_TS_JEST_TYPED=1 turns the type check on (no isolatedModules), like a repo without transpile-only.
const path = require('node:path');

const typed = process.env.BP_TS_JEST_TYPED === '1';
module.exports = {
  rootDir: __dirname,
  testRegex: '\\.spec\\.ts$',
  moduleFileExtensions: ['js', 'json', 'ts'],
  testEnvironment: 'node',
  cacheDirectory: path.join(__dirname, '.jest-cache'),
  transform: {
    '^.+\\.ts$': [
      process.env.BP_TS_JEST || 'ts-jest',
      typed
        ? { tsconfig: path.join(__dirname, 'tsconfig.typed.json'), diagnostics: true }
        : { tsconfig: { target: 'ES2022', module: 'commonjs', isolatedModules: true }, diagnostics: false },
    ],
  },
};
