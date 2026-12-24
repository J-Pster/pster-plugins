/**
 * Property run counts: fast locally (pre-push stays quick), thorough in CI.
 * A failing property prints its seed and shrunk counterexample; replay it with the seed (see fast-check.ts).
 */
const isCi = typeof process !== 'undefined' && Boolean(process.env.CI);

export const PROPERTY_RUNS = isCi ? 2000 : 200;

/** Optional fixed seed for a replay: PROPERTY_SEED=123456 npm test */
export const PROPERTY_SEED: number | undefined =
  typeof process !== 'undefined' && process.env.PROPERTY_SEED ? Number(process.env.PROPERTY_SEED) : undefined;
