import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  MUTANT_MARKER,
  evaluate,
  extractItems,
  loadContract,
  parseShard,
  prove,
  proveProblems,
  recoverJournal,
  reportFromStdout,
  siblingClaimIds,
  suiteMatchesFile,
} from './behavior-contract.mjs';

const SetupErrorLike = { name: 'Error', message: /runner fake/ };
const CLI = join(dirname(fileURLToPath(import.meta.url)), 'behavior-contract.mjs');

const SOURCE = `export function refresh(session) {
  if (session.revoked) throw new Error('revoked');
  if (session.expired) throw new Error('expired');
  return 'token';
}
`;

const TESTS = `import { refresh } from '../src/session.mjs';
import assert from 'node:assert/strict';

export const tests = [
  {
    name: 'refresh returns a token for a live session [claim:refresh.ok]',
    run: () => assert.equal(refresh({}), 'token'),
  },
  {
    name: 'refresh refuses a revoked session [claim:refresh.revoked]',
    run: () => assert.throws(() => refresh({ revoked: true }), /revoked/),
  },
  {
    name: 'refresh handles an expired session [claim:refresh.expired]',
    run: () => {
      try {
        refresh({ expired: true });
      } catch {
        // vacuous on purpose: passes whether or not the guard exists
      }
    },
  },
];
`;

/** Minimal test runner that writes a Jest-shaped JSON report. */
const RUNNER = `import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const report = args.find((arg) => arg.startsWith('--report=')).slice('--report='.length);
const filterArg = args.find((arg) => arg.startsWith('--filter='));
const filter = filterArg ? new RegExp(filterArg.slice('--filter='.length)) : null;
if (filter && process.env.BEHAVIOR_CONTRACT_TEST_KILL) process.kill(process.ppid, 'SIGKILL');
const testResults = [];
for (const file of args.filter((arg) => !arg.startsWith('--'))) {
  const assertionResults = [];
  try {
    const { tests } = await import(pathToFileURL(resolve(file)).href);
    for (const entry of tests) {
      if (filter && !filter.test(entry.name)) continue;
      let status = 'passed';
      try {
        entry.run();
      } catch {
        status = 'failed';
      }
      assertionResults.push({ fullName: entry.name, status });
    }
  } catch {
    // an unloadable file reports no assertions, like a suite that failed to compile
  }
  testResults.push({ name: resolve(file), assertionResults });
}
writeFileSync(report, JSON.stringify({ testResults }));
`;

/**
 * A runner shaped like a bundling builder (Angular's unit-test): files come as `--include=<file>`,
 * the report goes to stdout after build output, each suite is named after its bundle, and a file
 * that does not load prints no report at all.
 */
const BUNDLING_RUNNER = `import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const files = process.argv.slice(2).filter((arg) => arg.startsWith('--include=')).map((arg) => arg.slice('--include='.length));
if (process.env.RUNNER_NEEDS_ENV && process.env.RUNNER_SETTING !== 'on') process.exit(3);
console.log('Building...');
console.log('{"level":"info","message":"a log line that is JSON but not the report"}');
const testResults = [];
for (const file of files) {
  let tests;
  try {
    ({ tests } = await import(pathToFileURL(resolve(file)).href));
  } catch {
    console.log('Application bundle generation failed.');
    process.exit(1);
  }
  const assertionResults = tests.map((entry) => {
    try {
      entry.run();
      return { fullName: entry.name, status: 'passed' };
    } catch {
      return { fullName: entry.name, status: 'failed' };
    }
  });
  const bundle = 'spec-' + file.replace(/^test\\//, '').replace(/\\.mjs$/, '').split('/').join('-') + '.js';
  testResults.push({ name: resolve('dist/test-out/run-1', bundle), assertionResults });
}
console.log(JSON.stringify({ numTotalTestSuites: testResults.length, testResults }));
`;

/**
 * A runner in watch mode, shaped like a bundling builder that stays alive: it runs the bundling
 * runner once at start and again each time a file under src/ changes, and passes its output on.
 * WATCH_DEAF=1 never reruns (a watcher that misses changes); WATCH_TWICE=1 runs twice per change.
 */
const WATCH_RUNNER = `import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

writeFileSync('watch.pid', String(process.pid));
const args = process.argv.slice(2);
const state = () => readdirSync('src').sort().map((name) => readFileSync('src/' + name, 'utf8')).join('\\u0000');
const run = () => {
  const done = spawnSync(process.execPath, ['bundling-runner.mjs', ...args], { encoding: 'utf8' });
  process.stdout.write(done.stdout);
};
let seen = state();
run();
setInterval(() => {
  if (process.env.WATCH_DEAF) return;
  const now = state();
  if (now === seen) return;
  seen = now;
  console.log('Changes detected. Rebuilding...');
  run();
  if (process.env.WATCH_TWICE) {
    console.log('Changes detected. Rebuilding...');
    run();
  }
}, 20);
`;

const LOGOUT_SOURCE = `export function logout(session) {
  session.open = false;
  return 204;
}
`;

const LOGOUT_TESTS = `import { logout } from '../src/logout.mjs';
import assert from 'node:assert/strict';

export const tests = [
  {
    name: 'logout closes the session [claim:logout.closes]',
    run: () => {
      const session = { open: true };
      logout(session);
      assert.equal(session.open, false);
    },
  },
  {
    name: 'logout answers 204 [claim:logout.status]',
    run: () => assert.equal(logout({}), 204),
  },
];
`;

/** The fixture plus a second source file and proof file, behind a runner that also has a watch mode. */
function watchFixture() {
  const made = fixture((contract) => {
    contract.runners.fake = {
      run: [process.execPath, 'bundling-runner.mjs', '--include={file}'],
      report: 'stdout',
      suiteName: { pattern: '^test/(.*)\\.mjs$', template: 'spec-$1.js', pathSeparator: '-' },
      env: { RUNNER_SETTING: 'on' },
      watch: {
        run: [process.execPath, 'watch-runner.mjs', '--include={file}'],
        buildFailed: 'Application bundle generation failed',
        runStarted: 'Changes detected',
        startTimeoutSeconds: 20,
        cycleTimeoutSeconds: 2,
        settleMilliseconds: 150,
      },
    };
    contract.claims[0].control.replace = 'return (;';
    const logoutClaim = (id, find, replace) => ({
      id,
      statement: id,
      polarity: 'positive',
      proof: { runner: 'fake', file: 'test/logout.test.mjs' },
      control: { file: 'src/logout.mjs', find, replace },
    });
    // The logout claims sit between the session ones, so the tool has to group controls by file.
    contract.claims.splice(
      1,
      0,
      logoutClaim('logout.closes', 'session.open = false;', 'session.open = true;'),
    );
    contract.claims.push(logoutClaim('logout.status', 'return 204;', 'return 500;'));
  });
  writeFileSync(join(made.root, 'bundling-runner.mjs'), BUNDLING_RUNNER);
  writeFileSync(join(made.root, 'watch-runner.mjs'), WATCH_RUNNER);
  writeFileSync(join(made.root, 'src/logout.mjs'), LOGOUT_SOURCE);
  writeFileSync(join(made.root, 'test/logout.test.mjs'), LOGOUT_TESTS);
  return made;
}

const WATCH_VERDICTS = [
  ['refresh.ok', 'passed', 'invalid'],
  ['logout.closes', 'passed', 'killed'],
  ['refresh.revoked', 'passed', 'killed'],
  ['refresh.expired', 'passed', 'survived'],
  ['logout.status', 'passed', 'killed'],
];

/** Runs prove on the watch fixture and checks the sources are restored and the watcher is gone. */
async function proveWatching(options = {}, env = {}) {
  const { root, contractPath } = watchFixture();
  const lines = [];
  Object.assign(process.env, env);
  try {
    const loaded = loadContract(contractPath);
    const outcomes = prove(loaded.contract, loaded.root, { ...options, log: (line) => lines.push(line) });
    assert.equal(readFileSync(join(root, 'src/session.mjs'), 'utf8'), SOURCE);
    assert.equal(readFileSync(join(root, 'src/logout.mjs'), 'utf8'), LOGOUT_SOURCE);
    const pidFile = join(root, 'watch.pid');
    let pid = null;
    try {
      pid = Number(readFileSync(pidFile, 'utf8'));
    } catch {
      // the watching runner never started
    }
    if (pid !== null) {
      // The killed child is reaped on a later turn of the event loop.
      await new Promise((done) => setTimeout(done, 300));
      assert.throws(() => process.kill(pid, 0), 'the watching runner must not outlive prove');
    }
    return {
      verdicts: outcomes.map((outcome) => [outcome.id, outcome.proof, outcome.control]),
      lines,
      started: pid !== null,
    };
  } finally {
    for (const name of Object.keys(env)) delete process.env[name];
    rmSync(root, { recursive: true, force: true });
  }
}

function baseContract() {
  return {
    feature: 'fixture',
    dimensions: [
      {
        id: 'rejections',
        extractor: 'regex',
        files: ['src/session.mjs'],
        pattern: "throw new Error\\('([a-z]+)'\\)",
        minCount: 2,
        canary: 'revoked',
      },
    ],
    runners: {
      fake: {
        run: [process.execPath, 'runner.mjs', '--report={report}', '{files}'],
        filter: ['--filter={pattern}'],
      },
    },
    claims: [
      {
        id: 'refresh.ok',
        statement: 'a live session gets a token',
        polarity: 'positive',
        proof: { runner: 'fake', file: 'test/session.test.mjs' },
        control: { file: 'src/session.mjs', find: "return 'token';", replace: "return '';" },
      },
      {
        id: 'refresh.revoked',
        statement: 'a revoked session is refused',
        polarity: 'negative',
        covers: ['rejections:revoked'],
        proof: { runner: 'fake', file: 'test/session.test.mjs' },
        control: { file: 'src/session.mjs', find: 'if (session.revoked)', replace: 'if (false)' },
      },
      {
        id: 'refresh.expired',
        statement: 'an expired session is refused',
        polarity: 'negative',
        covers: ['rejections:expired'],
        proof: { runner: 'fake', file: 'test/session.test.mjs' },
        control: { file: 'src/session.mjs', find: 'if (session.expired)', replace: 'if (false)' },
      },
    ],
  };
}

function fixture(mutateContract = () => {}) {
  const root = mkdtempSync(join(tmpdir(), 'behavior-contract-test-'));
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'test'));
  writeFileSync(join(root, 'src/session.mjs'), SOURCE);
  writeFileSync(join(root, 'test/session.test.mjs'), TESTS);
  writeFileSync(join(root, 'runner.mjs'), RUNNER);
  const contract = baseContract();
  mutateContract(contract);
  const contractPath = join(root, 'fixture.contract.json');
  writeFileSync(contractPath, JSON.stringify(contract));
  return { root, contractPath };
}

function kinds(mutateContract) {
  const { root, contractPath } = fixture(mutateContract);
  try {
    const loaded = loadContract(contractPath);
    return evaluate(loaded.contract, loaded.root).problems.map((problem) => problem.kind);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function cli(contractPath, command, ...extra) {
  return spawnSync(process.execPath, [CLI, command, `--contract=${contractPath}`, ...extra], {
    encoding: 'utf8',
  });
}

test('a contract that covers every extracted item is clean', () => {
  assert.deepEqual(kinds(), []);
});

test('an extracted item with no claim, exclusion or known gap is UNCOVERED', () => {
  assert.deepEqual(
    kinds((contract) => {
      contract.claims[2].covers = [];
    }),
    ['UNCOVERED'],
  );
});

test('an exclusion with a reason closes the gap; a known gap needs its ceiling', () => {
  assert.deepEqual(
    kinds((contract) => {
      contract.claims[2].covers = [];
      contract.exclusions = [{ item: 'rejections:expired', reason: 'checked upstream' }];
    }),
    [],
  );
  assert.deepEqual(
    kinds((contract) => {
      contract.claims[2].covers = [];
      contract.knownGaps = [{ item: 'rejections:expired', reason: 'not tested yet' }];
    }),
    ['CEILING_EXCEEDED'],
  );
  assert.deepEqual(
    kinds((contract) => {
      contract.claims[2].covers = [];
      contract.knownGaps = [{ item: 'rejections:expired', reason: 'not tested yet' }];
      contract.ceilings = { knownGaps: 1 };
    }),
    [],
  );
});

test('a ceiling above the real count must be lowered', () => {
  assert.deepEqual(
    kinds((contract) => {
      contract.ceilings = { knownGaps: 3 };
    }),
    ['CEILING_NOT_LOWERED'],
  );
});

test('registries and covers are two-sided: stale and redundant entries fail', () => {
  assert.deepEqual(
    kinds((contract) => {
      contract.claims[1].covers.push('rejections:gone');
    }),
    ['STALE_COVER'],
  );
  assert.deepEqual(
    kinds((contract) => {
      contract.exclusions = [{ item: 'rejections:gone', reason: 'removed long ago' }];
    }),
    ['STALE_REGISTRY'],
  );
  assert.deepEqual(
    kinds((contract) => {
      contract.exclusions = [{ item: 'rejections:revoked', reason: 'also claimed' }];
    }),
    ['REDUNDANT_REGISTRY'],
  );
});

test('a claim whose tag is in no test title, and a tag for no claim, both fail', () => {
  assert.deepEqual(
    kinds((contract) => {
      contract.claims[1].id = 'refresh.renamed';
    }),
    ['PROOF_TAG_MISSING', 'STALE_TAG'],
  );
});

test('a tag defined by another contract of the same folder is not stale, and a shared id is a duplicate', () => {
  const { root, contractPath } = fixture((contract) => {
    contract.claims[1].id = 'refresh.renamed';
  });
  try {
    const sibling = baseContract();
    sibling.feature = 'sibling';
    sibling.claims = sibling.claims.filter((claim) => claim.id === 'refresh.revoked');
    writeFileSync(join(root, 'sibling.contract.json'), JSON.stringify(sibling));
    const loaded = loadContract(contractPath);
    const siblings = siblingClaimIds(contractPath);
    assert.deepEqual([...siblings], [['refresh.revoked', 'sibling']]);

    const alone = evaluate(loaded.contract, loaded.root).problems.map((problem) => problem.kind);
    const together = evaluate(loaded.contract, loaded.root, { siblingClaimIds: siblings }).problems.map(
      (problem) => problem.kind,
    );
    assert.deepEqual(alone, ['PROOF_TAG_MISSING', 'STALE_TAG']);
    assert.deepEqual(together, ['PROOF_TAG_MISSING']);

    const clash = evaluate(loaded.contract, loaded.root, {
      siblingClaimIds: new Map([[loaded.contract.claims[0].id, 'sibling']]),
    }).problems.filter((problem) => problem.kind === 'DUPLICATE_CLAIM');
    assert.equal(clash.length, 1);
    assert.match(clash[0].detail, /also defined by contract sibling/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a control anchor that is missing or ambiguous is stale', () => {
  assert.deepEqual(
    kinds((contract) => {
      contract.claims[1].control.find = 'if (session.deleted)';
    }),
    ['CONTROL_STALE'],
  );
  assert.deepEqual(
    kinds((contract) => {
      contract.claims[1].control.find = 'throw new Error';
    }),
    ['CONTROL_STALE'],
  );
});

test('a polarity rule requires each item of a dimension to have both kinds of claim', () => {
  assert.deepEqual(
    kinds((contract) => {
      contract.rules = [{ dimension: 'rejections', requirePolarities: ['negative', 'positive'] }];
    }),
    ['POLARITY_MISSING', 'POLARITY_MISSING'],
  );
});

test('a waived control counts against its ceiling', () => {
  assert.deepEqual(
    kinds((contract) => {
      contract.claims[2].control = { waived: 'equivalent mutant' };
    }),
    ['CEILING_EXCEEDED'],
  );
});

test('prove: a real test kills its mutant, a vacuous test lets it survive, a broken mutant is invalid', () => {
  const { root, contractPath } = fixture((contract) => {
    contract.claims[0].control.replace = 'return (;';
  });
  try {
    const loaded = loadContract(contractPath);
    const outcomes = prove(loaded.contract, loaded.root);
    assert.deepEqual(
      outcomes.map((outcome) => [outcome.id, outcome.proof, outcome.control]),
      [
        ['refresh.ok', 'passed', 'invalid'],
        ['refresh.revoked', 'passed', 'killed'],
        ['refresh.expired', 'passed', 'survived'],
      ],
    );
    assert.deepEqual(
      proveProblems(outcomes).map((problem) => problem.kind),
      ['CONTROL_INVALID', 'CONTROL_SURVIVED'],
    );
    assert.equal(readFileSync(join(root, 'src/session.mjs'), 'utf8'), SOURCE);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('prove: a runner that reports on stdout under bundle names gives the same verdicts', () => {
  const { root, contractPath } = fixture((contract) => {
    contract.runners.fake = {
      run: [process.execPath, 'bundling-runner.mjs', '--include={file}'],
      report: 'stdout',
      suiteName: { pattern: '^test/(.*)\\.mjs$', template: 'spec-$1.js', pathSeparator: '-' },
    };
    contract.claims[0].control.replace = 'return (;';
  });
  try {
    writeFileSync(join(root, 'bundling-runner.mjs'), BUNDLING_RUNNER);
    const loaded = loadContract(contractPath);
    const outcomes = prove(loaded.contract, loaded.root);
    assert.deepEqual(
      outcomes.map((outcome) => [outcome.id, outcome.proof, outcome.control]),
      [
        ['refresh.ok', 'passed', 'invalid'],
        ['refresh.revoked', 'passed', 'killed'],
        ['refresh.expired', 'passed', 'survived'],
      ],
    );
    assert.equal(readFileSync(join(root, 'src/session.mjs'), 'utf8'), SOURCE);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('prove: a watching runner gives the verdicts of one process per control, in contract order', async () => {
  const { verdicts, lines, started } = await proveWatching();
  assert.deepEqual(verdicts, WATCH_VERDICTS);
  assert.equal(started, true);
  assert.ok(lines.some((line) => line.includes('(watch)')));
  assert.ok(!lines.some((line) => line.includes('own process')), lines.join('\n'));
  // Controls of one source file run back to back, whatever their order in the contract.
  assert.deepEqual(
    lines.filter((line) => line.startsWith('control:')).map((line) => line.split(' ')[1]),
    ['refresh.ok', 'refresh.revoked', 'refresh.expired', 'logout.closes', 'logout.status'],
  );
});

test('prove: a watching runner that misses a change falls back to one process for that control', async () => {
  const { verdicts, lines } = await proveWatching({}, { WATCH_DEAF: '1' });
  assert.deepEqual(verdicts, WATCH_VERDICTS);
  assert.ok(lines.some((line) => line.includes('no verdict for refresh.ok')), lines.join('\n'));
});

test('prove: a second run for one change is not read as the next control', async () => {
  const { verdicts } = await proveWatching({}, { WATCH_TWICE: '1' });
  assert.deepEqual(verdicts, WATCH_VERDICTS);
});

test('prove: watch off, or no controls to run, never starts the watching runner', async () => {
  const off = await proveWatching({ watch: false });
  assert.deepEqual(off.verdicts, WATCH_VERDICTS);
  assert.equal(off.started, false);
  const proofsOnly = await proveWatching({ skipControls: true });
  assert.equal(proofsOnly.started, false);
  assert.deepEqual(
    proofsOnly.verdicts.map((verdict) => verdict[1]),
    ['passed', 'passed', 'passed', 'passed', 'passed'],
  );
});

test('prove: runner.env reaches the runner, in its own process and in watch mode', async () => {
  // The fixture runner exits without a report unless RUNNER_SETTING=on, which only runner.env provides.
  const { verdicts } = await proveWatching({}, { RUNNER_NEEDS_ENV: '1' });
  assert.deepEqual(verdicts, WATCH_VERDICTS);
  const cold = await proveWatching({ watch: false }, { RUNNER_NEEDS_ENV: '1' });
  assert.deepEqual(cold.verdicts, WATCH_VERDICTS);
});

test('a watch mode needs its command, a place for the proof files and the build failure text', () => {
  const broken = (watch) => {
    const { root, contractPath } = fixture((contract) => {
      contract.runners.fake.watch = watch;
    });
    try {
      assert.throws(() => loadContract(contractPath), SetupErrorLike);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  broken({ buildFailed: 'failed' });
  broken({ run: [process.execPath, 'watch-runner.mjs'], buildFailed: 'failed' });
  broken({ run: [process.execPath, 'watch-runner.mjs', '{files}'] });
});

test('reportFromStdout finds the report after build output and returns null when there is none', () => {
  const report = { numTotalTestSuites: 1, testResults: [{ name: 'a', assertionResults: [] }] };
  const noisy = `Building...\n{"level":"info"}\n{ not json\n${JSON.stringify(report)}\n`;
  assert.deepEqual(reportFromStdout(noisy), report);
  assert.deepEqual(reportFromStdout(`${JSON.stringify(report)}\nDone in 3s\n`), report);
  assert.deepEqual(reportFromStdout(JSON.stringify(report, null, 2)), report);
  assert.equal(reportFromStdout('Building...\nApplication bundle generation failed.\n'), null);
  assert.equal(reportFromStdout('{"level":"info"}\n'), null);
});

test('suiteMatchesFile: absolute path by default, rewritten bundle name with suiteName', () => {
  const root = resolve('/repo');
  assert.equal(suiteMatchesFile(root, {}, join(root, 'src/a.spec.ts'), 'src/a.spec.ts'), true);
  assert.equal(suiteMatchesFile(root, {}, join(root, 'src/b.spec.ts'), 'src/a.spec.ts'), false);
  const bundling = {
    suiteName: { pattern: '^src/(.*)\\.ts$', template: 'spec-$1.js', pathSeparator: '-' },
  };
  const bundle = join(root, 'dist/test-out/20260101/spec-app-core-guards-auth.guard.spec.js');
  assert.equal(suiteMatchesFile(root, bundling, bundle, 'src/app/core/guards/auth.guard.spec.ts'), true);
  assert.equal(suiteMatchesFile(root, bundling, bundle, 'src/app/core/guards/admin.guard.spec.ts'), false);
  assert.equal(suiteMatchesFile(root, bundling, bundle, 'src/app/core/auth.guard.spec.ts'), false);
});

test('a runner needs a report source and a place for the proof files', () => {
  const broken = (mutate) => {
    const { root, contractPath } = fixture(mutate);
    try {
      assert.throws(() => loadContract(contractPath), SetupErrorLike);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  broken((contract) => {
    contract.runners.fake.run = [process.execPath, 'runner.mjs', '{files}'];
  });
  broken((contract) => {
    contract.runners.fake.run = [process.execPath, 'runner.mjs', '--report={report}'];
  });
  broken((contract) => {
    contract.runners.fake.report = 'stderr';
  });
  broken((contract) => {
    contract.runners.fake.suiteName = { pattern: '^test/' };
  });
  const { root, contractPath } = fixture((contract) => {
    contract.runners.fake = { run: [process.execPath, 'runner.mjs', '--include={file}'], report: 'stdout' };
  });
  try {
    assert.equal(loadContract(contractPath).contract.runners.fake.report, 'stdout');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('prove: shards are disjoint, cover every claim together and reject a malformed value', () => {
  const { root, contractPath } = fixture();
  try {
    const loaded = loadContract(contractPath);
    const idsOf = (shard) =>
      prove(loaded.contract, loaded.root, { shard, skipControls: true }).map((outcome) => outcome.id);
    const first = idsOf(parseShard('1/2'));
    const second = idsOf(parseShard('2/2'));
    assert.deepEqual(first.filter((id) => second.includes(id)), []);
    assert.deepEqual(
      [...first, ...second].sort(),
      loaded.contract.claims.map((claim) => claim.id).sort(),
    );
    assert.ok(first.length > 0 && second.length > 0);

    for (const bad of ['0/2', '3/2', '1', 'a/b']) {
      const run = cli(contractPath, 'prove', `--shard=${bad}`);
      assert.equal(run.status, 2, bad);
      assert.match(run.stderr, /--shard must be <index>\/<count>/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('prove: a failing proof is reported and its control is not run', () => {
  const { root, contractPath } = fixture();
  try {
    writeFileSync(join(root, 'src/session.mjs'), SOURCE.replace("return 'token'", "return 'other'"));
    const loaded = loadContract(contractPath);
    const outcomes = prove(loaded.contract, loaded.root, { only: ['refresh.ok'] });
    assert.deepEqual(outcomes, [{ id: 'refresh.ok', proof: 'failed', control: 'skipped' }]);
    assert.deepEqual(
      proveProblems(outcomes).map((problem) => problem.kind),
      ['PROOF_NOT_PASSING'],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a mutated file left by a killed run is restored by the next run and flagged until then', () => {
  const { root, contractPath } = fixture();
  try {
    const loaded = loadContract(contractPath);
    const sourcePath = join(root, 'src/session.mjs');
    const killed = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { loadContract, prove } from ${JSON.stringify(CLI)};
         const { contract, root } = loadContract(${JSON.stringify(contractPath)});
         prove(contract, root, { only: ['refresh.revoked'] });`,
      ],
      { encoding: 'utf8', env: { ...process.env, BEHAVIOR_CONTRACT_TEST_KILL: '1' } },
    );
    assert.equal(killed.signal, 'SIGKILL');
    assert.ok(readFileSync(sourcePath, 'utf8').includes(MUTANT_MARKER));
    assert.deepEqual(
      evaluate(loaded.contract, loaded.root).problems.map((problem) => problem.kind),
      ['CONTROL_STALE', 'MUTANT_LEFT_BEHIND'],
    );

    assert.equal(recoverJournal(loaded.root), sourcePath);
    assert.equal(readFileSync(sourcePath, 'utf8'), SOURCE);
    assert.equal(recoverJournal(loaded.root), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('CLI: exit 0 when clean, 1 on a policy failure, 2 on a broken extractor', () => {
  const clean = fixture();
  const gap = fixture((contract) => {
    contract.claims[2].covers = [];
  });
  const broken = fixture((contract) => {
    contract.dimensions[0].minCount = 5;
  });
  const noCanary = fixture((contract) => {
    contract.dimensions[0].canary = 'deleted';
  });
  try {
    const ok = cli(clean.contractPath, 'check');
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /2 items, 3 claims.*clean/);
    const failed = cli(gap.contractPath, 'check');
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /\[UNCOVERED\] rejections:expired/);
    assert.equal(cli(broken.contractPath, 'check').status, 2);
    assert.equal(cli(noCanary.contractPath, 'check').status, 2);
    const proved = cli(clean.contractPath, 'prove', '--json');
    assert.equal(proved.status, 1);
    assert.deepEqual(
      JSON.parse(proved.stdout).problems.map((problem) => problem.id),
      ['refresh.expired'],
    );
    const inventory = cli(clean.contractPath, 'inventory');
    assert.match(inventory.stdout, /rejections:revoked\trefresh\.revoked/);
    const directory = cli(clean.root, 'check', '--json');
    assert.equal(directory.status, 0, directory.stderr);
    assert.equal(JSON.parse(directory.stdout).feature, 'fixture');
    assert.equal(cli(join(clean.root, 'src'), 'check').status, 2);
  } finally {
    for (const made of [clean, gap, broken, noCanary]) {
      rmSync(made.root, { recursive: true, force: true });
    }
  }
});

function resolveTypescript() {
  const roots = [process.cwd(), process.env.BEHAVIOR_CONTRACT_TYPESCRIPT_ROOT].filter(Boolean);
  for (const root of roots) {
    try {
      return createRequire(join(root, 'package.json')).resolve('typescript');
    } catch {
      // try the next root
    }
  }
  return null;
}

test('ts-throw-sites names each site by file, enclosing function, thrown thing and ordinal', (t) => {
  const typescript = resolveTypescript();
  if (typescript === null) {
    t.skip('typescript is not installed here');
    return;
  }
  const root = mkdtempSync(join(tmpdir(), 'behavior-contract-ts-'));
  process.env.BEHAVIOR_CONTRACT_TYPESCRIPT = typescript;
  try {
    writeFileSync(
      join(root, 'guard.ts'),
      `export class Guard {
  async check(row: { revoked: boolean; expired: boolean }) {
    if (row.revoked) throw new UnauthorizedException('Invalid session');
    if (row.expired) throw await this.failRefresh(row, 'expired', true);
    try {
      return 1;
    } catch (err: unknown) {
      throw err;
    }
  }
  private readonly other = () => {
    throw new UnauthorizedException('a');
    throw new UnauthorizedException('b');
  };
}
`,
    );
    const dimension = {
      id: 'rejections',
      extractor: 'ts-throw-sites',
      files: ['guard.ts'],
      ignoreRethrow: true,
      minCount: 1,
      canary: 'guard.ts#check#UnauthorizedException#1',
    };
    assert.deepEqual(
      [...extractItems({ dimensions: [dimension] }, root).keys()],
      [
        'rejections:guard.ts#check#UnauthorizedException#1',
        'rejections:guard.ts#check#failRefresh:expired#1',
        'rejections:guard.ts#other#UnauthorizedException#1',
        'rejections:guard.ts#other#UnauthorizedException#2',
      ],
    );
    const withRethrow = extractItems({ dimensions: [{ ...dimension, ignoreRethrow: false }] }, root);
    assert.ok(withRethrow.has('rejections:guard.ts#check#rethrow:err#1'));
  } finally {
    delete process.env.BEHAVIOR_CONTRACT_TYPESCRIPT;
    rmSync(root, { recursive: true, force: true });
  }
});

test('CLI prints output and keeps its exit code when started through a symlink', () => {
  const root = mkdtempSync(join(tmpdir(), 'bc-symlink-'));
  try {
    const scriptsDir = dirname(CLI);
    const dirLink = join(root, 'dir-link');
    const fileLink = join(root, 'file-link.mjs');
    symlinkSync(scriptsDir, dirLink, 'dir');
    symlinkSync(CLI, fileLink, 'file');
    const direct = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
    const via = [join(dirLink, 'behavior-contract.mjs'), fileLink];
    for (const path of via) {
      const linked = spawnSync(process.execPath, [path, '--help'], { encoding: 'utf8' });
      assert.equal(linked.status, direct.status, `exit code through ${path}`);
      assert.notEqual(`${linked.stdout}${linked.stderr}`.trim(), '', `output through ${path}`);
    }
    assert.notEqual(`${direct.stdout}${direct.stderr}`.trim(), '', 'direct run has output');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
