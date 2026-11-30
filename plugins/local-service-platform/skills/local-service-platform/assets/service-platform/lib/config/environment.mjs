// The only module of the runtime that reads the process environment, so repositories that restrict
// `process.env` to config modules (for example an ESLint rule scoped to `**/config/**`) can lint
// the runtime as is.

/** A copy of the environment this CLI was started with. */
export function inheritedEnv() {
  return { ...process.env };
}

/** PATH and PATHEXT, for resolving commands. */
export function commandSearchEnv() {
  return { pathEnv: process.env.PATH, pathExt: process.env.PATHEXT };
}
