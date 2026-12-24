/**
 * node:test reporter that writes one Jest-shaped JSON report (used by the `node-test` adapter):
 *   node --test --test-reporter=<this file> --test-reporter-destination=<report.json> <files>
 * Each test's fullName is its ancestors' names and its own, joined by spaces (as Jest does).
 * A file that fails to load (syntax error, missing export) becomes a suite with status "failed" and
 * its stderr as `message`, the same shape as Jest's "Test suite failed to run".
 */
import { basename, resolve } from 'node:path';

function messageOf(error) {
  if (!error) return 'test failed';
  const cause = error.cause;
  const real = cause && typeof cause === 'object' && typeof cause.message === 'string' ? cause : error;
  if (error.failureType === 'testTimeoutFailure') return `Error: ${error.message}`;
  if (error.failureType === 'cancelledByParent') return `Error: cancelled by parent: ${error.message}`;
  const stack = typeof real.stack === 'string' && real.stack.length ? real.stack : `${real.name ?? 'Error'}: ${real.message}`;
  return stack.startsWith(real.name ?? '') || stack.includes(': ') ? stack : `${real.name}: ${stack}`;
}

function isAssertion(error) {
  const real = error?.cause && typeof error.cause === 'object' ? error.cause : error;
  return real?.code === 'ERR_ASSERTION' || real?.name === 'AssertionError';
}

// node:test names a file-level test after the path it was given (relative or absolute).
const isFileName = (name, file) => name === basename(file) || resolve(String(name)) === file;

export default async function* jestShapedReporter(source) {
  const files = new Map();
  const stderr = new Map();
  const fileOf = (name) => {
    const key = resolve(name ?? '<unknown>');
    if (!files.has(key)) files.set(key, { name: key, stack: [], children: 0, loadFailure: null, assertionResults: [] });
    return files.get(key);
  };
  for await (const event of source) {
    const data = event.data ?? {};
    if (event.type === 'test:stderr' || event.type === 'test:stdout') {
      if (event.type === 'test:stderr') {
        const key = resolve(data.file ?? '<unknown>');
        stderr.set(key, (stderr.get(key) ?? '') + String(data.message ?? ''));
      }
      continue;
    }
    if (event.type === 'test:start') {
      const file = fileOf(data.file);
      file.stack.length = data.nesting;
      file.stack[data.nesting] = data.name;
      if (data.nesting > 0) file.children += 1;
      continue;
    }
    if (event.type !== 'test:pass' && event.type !== 'test:fail') continue;
    const file = fileOf(data.file);
    const details = data.details ?? {};
    if (details.type === 'suite') continue; // a describe(): its tests are reported one by one
    const error = details.error;
    if (event.type === 'test:fail' && data.nesting === 0 && file.children === 0 && isFileName(data.name, file.name) && !(error?.cause instanceof Object)) {
      file.loadFailure = messageOf(error);
      continue;
    }
    const ancestors = file.stack.slice(0, data.nesting).filter((n) => n !== undefined);
    const fullName = [...ancestors, data.name].join(' ');
    const skipped = data.skip !== undefined && data.skip !== false;
    const todo = data.todo !== undefined && data.todo !== false;
    if (event.type === 'test:pass') {
      file.assertionResults.push({ fullName, title: data.name, status: skipped || todo ? 'pending' : 'passed', failureMessages: [], failureDetails: [] });
    } else {
      file.assertionResults.push({
        fullName,
        title: data.name,
        status: todo ? 'pending' : 'failed',
        failureMessages: [messageOf(error)],
        failureDetails: [isAssertion(error) ? { matcherResult: { pass: false, name: error?.cause?.operator ?? 'assert' } } : {}],
      });
    }
  }
  const testResults = [...files.values()].map((file) => {
    if (file.loadFailure !== null && file.assertionResults.length === 0) {
      const message = `Test suite failed to run\n${stderr.get(file.name) ?? [...stderr.values()].join('') ?? ''}\n${file.loadFailure}`;
      return { name: file.name, status: 'failed', message, assertionResults: [] };
    }
    const failed = file.assertionResults.some((a) => a.status === 'failed');
    return { name: file.name, status: failed ? 'failed' : 'passed', message: '', assertionResults: file.assertionResults };
  });
  yield `${JSON.stringify({ testResults })}\n`;
}
