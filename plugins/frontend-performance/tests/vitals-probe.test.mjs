import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  aggregateRuns,
  buildEffectiveCaptureBudget,
  compareCaptures,
  createCdpNetworkTracker,
  detectDuplicateGets,
  detectFailedReads,
  detectNPlusOne,
  evaluateBudgets,
  evaluateHeapLeak,
  normalizeRoutePattern,
  parseArgs,
  percentile,
  runHiddenPollCheck,
  runLeakCycles,
  runSingleCapturePass,
} from '../skills/frontend-performance/scripts/vitals-probe.mjs';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = resolve(THIS_DIR, '../skills/frontend-performance/scripts/vitals-probe.mjs');
const TEMPLATE_BUDGET_PATH = resolve(
  THIS_DIR,
  '../skills/frontend-performance/templates/vitals-budget.example.json'
);

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'vitals-probe-test-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('vitals-probe.mjs pure math, network detectors, heap-leak & budget evaluators', () => {
  it('computes interpolated percentiles and aggregates runs discarding warmup run 0', () => {
    assert.equal(percentile([10, 20, 30, 40, 50], 50), 30);
    assert.equal(percentile([10, 20, 30, 40, 50], 90), 46);
    assert.equal(percentile([], 50), null);

    const runs = [
      // Run 0 warmup outlier (must be discarded)
      { lcpMs: 9000, inpMs: 800, cls: 0.5, lcpSelector: 'div.warmup', lcpSubparts: { ttfbMs: 900 } },
      { lcpMs: 1800, inpMs: 120, cls: 0.01, lcpSelector: 'main > table.a', lcpSubparts: { ttfbMs: 120 } },
      { lcpMs: 2000, inpMs: 140, cls: 0.02, lcpSelector: 'main > table.b', lcpSubparts: { ttfbMs: 150 } },
      { lcpMs: 1900, inpMs: 130, cls: 0.0, lcpSelector: 'main > table.median', lcpSubparts: { ttfbMs: 140 } },
      { lcpMs: 2100, inpMs: 150, cls: 0.03, lcpSelector: 'main > table.c', lcpSubparts: { ttfbMs: 160 } },
      { lcpMs: 1850, inpMs: 125, cls: 0.01, lcpSelector: 'main > table.d', lcpSubparts: { ttfbMs: 130 } },
    ];

    const agg = aggregateRuns(runs);
    assert.equal(agg.totalRuns, 6);
    assert.equal(agg.measuredRuns, 5);
    assert.equal(agg.warmupDiscarded, true);
    assert.equal(agg.medians.lcpMs, 1900);
    assert.equal(agg.medians.inpMs, 130);
    assert.equal(agg.medians.lcpSelector, 'main > table.median');
    assert.equal(agg.medians.lcpSubparts.ttfbMs, 140);
    assert.equal(agg.min.lcpMs, 1800);
    assert.equal(agg.max.lcpMs, 2100);
    assert.equal(agg.p90.lcpMs, 2060);
  });

  it('normalizes UUIDs, integers, and hex IDs in route patterns', () => {
    assert.equal(
      normalizeRoutePattern('https://app.example.com/api/v1/orgs/550e8400-e29b-41d4-a716-446655440000/items/42?page=1'),
      '/api/v1/orgs/:id/items/:id'
    );
    assert.equal(
      normalizeRoutePattern('/api/objects/507f1f77bcf86cd799439011/details'),
      '/api/objects/:id/details'
    );
  });

  it('detects duplicate GETs within window, N+1 fan-out, and 403/404/5xx failed reads', () => {
    const requests = [
      { url: 'https://api.test/v1/me', method: 'GET', status: 200, resourceType: 'fetch', startMs: 100 },
      { url: 'https://api.test/v1/me', method: 'GET', status: 200, resourceType: 'fetch', startMs: 420 },
      // Outside 1000ms window -> should not cluster with a separate URL
      { url: 'https://api.test/v1/poll', method: 'GET', status: 200, resourceType: 'fetch', startMs: 100 },
      { url: 'https://api.test/v1/poll', method: 'GET', status: 200, resourceType: 'fetch', startMs: 2500 },
      // N+1 pattern (6 items > default 5)
      ...[1, 2, 3, 4, 5, 6].map((id) => ({
        url: `https://api.test/v1/tasks/${id}`,
        method: 'GET',
        status: 200,
        resourceType: 'fetch',
        startMs: 300 + id * 10,
      })),
      // Failed reads
      { url: 'https://api.test/v1/secret', method: 'GET', status: 403, resourceType: 'fetch', startMs: 500 },
      { url: 'https://api.test/v1/missing', method: 'GET', status: 404, resourceType: 'fetch', startMs: 520 },
      { url: 'https://api.test/v1/crash', method: 'GET', status: 502, resourceType: 'fetch', startMs: 540 },
      // Ignored POST 404 by default (mutations excluded)
      { url: 'https://api.test/v1/save', method: 'POST', status: 404, resourceType: 'fetch', startMs: 550 },
    ];

    const dups = detectDuplicateGets(requests, { windowMs: 1000 });
    assert.equal(dups.length, 1);
    assert.equal(dups[0].url, 'https://api.test/v1/me');
    assert.equal(dups[0].count, 2);

    const nPlusOne = detectNPlusOne(requests, { maxPatternCount: 5 });
    assert.equal(nPlusOne.length, 1);
    assert.equal(nPlusOne[0].pattern, '/v1/tasks/:id');
    assert.equal(nPlusOne[0].count, 6);

    const failed = detectFailedReads(requests);
    assert.equal(failed.length, 3);
    assert.deepEqual(
      failed.map((f) => f.status),
      [403, 404, 502]
    );
  });

  it('evaluates GC-stable vs leaking heap, node, and listener cycles', () => {
    const stable = evaluateHeapLeak([
      { cycle: 1, jsHeapUsedBytes: 20_000_000, domNodes: 800, jsEventListeners: 300 },
      { cycle: 2, jsHeapUsedBytes: 22_000_000, domNodes: 820, jsEventListeners: 310 },
      { cycle: 3, jsHeapUsedBytes: 21_500_000, domNodes: 815, jsEventListeners: 308 },
      { cycle: 4, jsHeapUsedBytes: 22_400_000, domNodes: 820, jsEventListeners: 312 },
      { cycle: 5, jsHeapUsedBytes: 22_300_000, domNodes: 818, jsEventListeners: 310 },
    ]);
    assert.equal(stable.leaked, false);
    assert.equal(stable.monotonicNodes, false);
    assert.equal(stable.monotonicListeners, false);

    const leaking = evaluateHeapLeak([
      { cycle: 1, jsHeapUsedBytes: 20_000_000, domNodes: 800, jsEventListeners: 300 },
      { cycle: 2, jsHeapUsedBytes: 22_000_000, domNodes: 850, jsEventListeners: 320 },
      { cycle: 3, jsHeapUsedBytes: 25_000_000, domNodes: 900, jsEventListeners: 340 },
      { cycle: 4, jsHeapUsedBytes: 28_000_000, domNodes: 950, jsEventListeners: 360 },
      { cycle: 5, jsHeapUsedBytes: 31_000_000, domNodes: 1000, jsEventListeners: 380 },
    ]);
    assert.equal(leaking.leaked, true);
    assert.equal(leaking.monotonicNodes, true);
    assert.equal(leaking.monotonicListeners, true);
    assert.ok(leaking.heapGrowthPct > 15);
  });

  it('evaluates budgets using templates/vitals-budget.example.json and compares captures', () => {
    const templateBudget = JSON.parse(readFileSync(TEMPLATE_BUDGET_PATH, 'utf8'));

    const passingReport = {
      medians: {
        ttfbMs: 140,
        fcpMs: 680,
        lcpMs: 1820,
        inpMs: 130,
        cls: 0.0,
        tbtMs: 110,
        loafCount: 2,
        maxLoafForcedLayoutMs: 4,
        scriptDurationMs: 400,
        layoutDurationMs: 30,
        recalcStyleDurationMs: 25,
        domNodes: 800,
        jsEventListeners: 300,
        apiRequestCount: 6,
        jsTransferBytes: 150000,
        firstWindowMaxJsChunkBytes: 120000,
      },
      anomalies: {
        duplicateGets: [],
        nPlusOnePatterns: [],
        failedReads: [],
        hiddenTabPollRequests: 0,
        heapLeak: { leaked: false, heapGrowthPct: 2.0, reasons: [] },
      },
    };
    assert.equal(evaluateBudgets(passingReport, templateBudget).passed, true);

    const failingReport = structuredClone(passingReport);
    failingReport.medians.lcpMs = 3100;
    failingReport.anomalies.hiddenTabPollRequests = 2;
    const evalFail = evaluateBudgets(failingReport, templateBudget);
    assert.equal(evalFail.passed, false);
    assert.ok(evalFail.violations.some((v) => v.metric === 'lcpMs' && v.severity === 'error'));
    assert.ok(evalFail.violations.some((v) => v.metric === 'hiddenTabPollRequests'));

    // compareCaptures enforces regressionDeltas from templateBudget
    const diffRegressed = compareCaptures(passingReport, failingReport, { budget: templateBudget });
    assert.equal(diffRegressed.exitCode, 1);
    assert.equal(diffRegressed.status, 'regressed');
    assert.ok(diffRegressed.regressions.some((r) => r.metric === 'lcpMs'));

    const diffImproved = compareCaptures(failingReport, passingReport, { budget: templateBudget });
    assert.equal(diffImproved.exitCode, 0);
    assert.equal(diffImproved.status, 'improved');
  });

  it('enforces template maxNPlusOneCount, custom heapLeak options, and effective budget gates for hidden polls/leaks', () => {
    const templateBudget = JSON.parse(readFileSync(TEMPLATE_BUDGET_PATH, 'utf8'));

    // N+1 pattern fails budget gate with shipped template (`network.maxNPlusOneCount: 5`)
    const nPlusOneReport = {
      medians: { lcpMs: 1500 },
      anomalies: {
        duplicateGets: [],
        nPlusOnePatterns: [{ method: 'GET', pattern: '/api/items/:id', count: 6 }],
        failedReads: [],
        hiddenTabPollRequests: 0,
        heapLeak: null,
      },
    };
    const nPlusOneEval = evaluateBudgets(nPlusOneReport, templateBudget);
    assert.equal(nPlusOneEval.passed, false);
    assert.ok(nPlusOneEval.violations.some((v) => v.metric === 'nPlusOnePatterns'));

    // Custom heapLeak options honor maxHeapGrowthPct and failOnMonotonic* flags
    const samples = [
      { cycle: 1, jsHeapUsedBytes: 10_000_000, domNodes: 500, jsEventListeners: 100 },
      { cycle: 2, jsHeapUsedBytes: 10_000_000, domNodes: 510, jsEventListeners: 110 },
      { cycle: 3, jsHeapUsedBytes: 11_000_000, domNodes: 520, jsEventListeners: 120 },
      { cycle: 4, jsHeapUsedBytes: 12_000_000, domNodes: 530, jsEventListeners: 130 },
    ];
    const strictLeak = evaluateHeapLeak(samples, {
      maxHeapGrowthPct: 15,
      failOnMonotonicNodes: true,
      failOnMonotonicListeners: true,
    });
    assert.equal(strictLeak.leaked, true);
    assert.equal(strictLeak.reasons.length, 3);

    const relaxedLeak = evaluateHeapLeak(samples, {
      maxHeapGrowthPct: 25,
      failOnMonotonicNodes: false,
      failOnMonotonicListeners: false,
    });
    assert.equal(relaxedLeak.leaked, false);
    assert.equal(relaxedLeak.monotonicNodes, true);
    assert.equal(relaxedLeak.monotonicListeners, true);

    // Non-zero maxHiddenTabPolls budget is honored instead of hardcoded > 0 failure
    const pollBudget = { network: { maxHiddenTabPolls: 3 } };
    const effectiveAllow = buildEffectiveCaptureBudget(pollBudget, { checkHiddenPoll: 60000 });
    const pollReport = {
      medians: {},
      anomalies: { duplicateGets: [], nPlusOnePatterns: [], failedReads: [], hiddenTabPollRequests: 2, heapLeak: null },
    };
    assert.equal(evaluateBudgets(pollReport, effectiveAllow).passed, true);

    // Without --budget, active --check-hidden-poll still reports a budgetViolation instead of PASS + exit 1
    const effectiveNoBudget = buildEffectiveCaptureBudget(null, { checkHiddenPoll: 60000, leakCycles: 3 });
    const noBudgetEval = evaluateBudgets(
      {
        medians: {},
        anomalies: {
          duplicateGets: [],
          nPlusOnePatterns: [],
          failedReads: [],
          hiddenTabPollRequests: 2,
          heapLeak: { leaked: true, heapGrowthPct: 40, reasons: ['grew'], fullDocumentReloads: 2 },
        },
      },
      effectiveNoBudget
    );
    assert.equal(noBudgetEval.passed, false);
    assert.ok(noBudgetEval.violations.some((v) => v.metric === 'hiddenTabPollRequests'));
    assert.ok(noBudgetEval.violations.some((v) => v.metric === 'heapLeak'));
    assert.ok(noBudgetEval.violations.some((v) => v.metric === 'heapLeakFullReloads' && v.severity === 'warn'));
  });

  it('tracks chunked transfer wire bytes via CDP encodedDataLength, primes warm pass cache, and runs SPA leak cycles', async () => {
    // 1. Pure CDP network tracker handles chunked responses without Content-Length and cached 0-byte loads
    let clockMs = 100;
    const tracker = createCdpNetworkTracker(() => clockMs);
    tracker.onRequestWillBeSent({
      requestId: 'r1',
      type: 'Script',
      request: { url: 'https://app.test/main.js', method: 'GET' },
    });
    clockMs = 160;
    tracker.onResponseReceived({
      requestId: 'r1',
      type: 'Script',
      response: { url: 'https://app.test/main.js', status: 200, headers: { 'transfer-encoding': 'chunked' }, encodedDataLength: 180 },
    });
    clockMs = 240;
    tracker.onLoadingFinished({ requestId: 'r1', encodedDataLength: 48200 });

    // Cached script with Content-Length header but 0 wire bytes on loadingFinished
    tracker.onRequestWillBeSent({
      requestId: 'r2',
      type: 'Script',
      request: { url: 'https://app.test/vendor.js', method: 'GET' },
    });
    tracker.onResponseReceived({
      requestId: 'r2',
      type: 'Script',
      response: { url: 'https://app.test/vendor.js', status: 200, headers: { 'Content-Length': '90000' }, encodedDataLength: 0 },
    });
    tracker.onLoadingFinished({ requestId: 'r2', encodedDataLength: 0 });

    const tracked = tracker.finalize([]);
    assert.equal(tracked.length, 2);
    assert.equal(tracked[0].encodedBytes, 48200);
    assert.equal(tracked[1].encodedBytes, 0);

    // Fallback when CDP emitted nothing
    const fallback = createCdpNetworkTracker().finalize([{ url: 'https://app.test/a.js', encodedBytes: 1234 }]);
    assert.equal(fallback[0].encodedBytes, 1234);

    // 2. Warm pass primes cache on a priming page before opening and measuring a second page in the same context
    const warmEvents = [];
    const fakeWarmBrowser = {
      async newContext() {
        let pageCounter = 0;
        return {
          async newPage() {
            const id = ++pageCounter;
            warmEvents.push(`newPage:${id}`);
            const listeners = new Map();
            return {
              id,
              on(evt, fn) {
                if (!listeners.has(evt)) listeners.set(evt, []);
                listeners.get(evt).push(fn);
              },
              async addInitScript() {},
              async goto(url) {
                warmEvents.push(`goto:${id}:${url}`);
                if (id === 2 && this._cdp) {
                  this._cdp.emit('Network.requestWillBeSent', {
                    requestId: 'chunked-js',
                    type: 'Script',
                    request: { url: 'https://app.test/chunk.js', method: 'GET' },
                  });
                  this._cdp.emit('Network.responseReceived', {
                    requestId: 'chunked-js',
                    type: 'Script',
                    response: { url: 'https://app.test/chunk.js', status: 200, headers: {}, encodedDataLength: 0 },
                  });
                  this._cdp.emit('Network.loadingFinished', { requestId: 'chunked-js', encodedDataLength: 32768 });
                }
              },
              async waitForTimeout() {},
              async evaluate() {
                return { devBuildDetected: false, ttfbMs: 50, fcpMs: 200, lcpMs: 400, cls: 0, tbtMs: 10, loafCount: 0, maxLoafForcedLayoutMs: 0, topLoafScripts: [] };
              },
              async close() {
                warmEvents.push(`closePage:${id}`);
              },
            };
          },
          async newCDPSession(page) {
            const cdpListeners = new Map();
            const session = {
              on(evt, fn) {
                if (!cdpListeners.has(evt)) cdpListeners.set(evt, []);
                cdpListeners.get(evt).push(fn);
              },
              emit(evt, payload) {
                for (const fn of cdpListeners.get(evt) ?? []) fn(payload);
              },
              async send(cmd, params) {
                if (cmd === 'Network.setCacheDisabled') {
                  warmEvents.push(`cacheDisabled:${page.id}:${params.cacheDisabled}`);
                }
                if (cmd === 'Performance.getMetrics') {
                  return { metrics: [{ name: 'JSHeapUsedSize', value: 10000000 }] };
                }
                return {};
              },
            };
            page._cdp = session;
            return session;
          },
          async close() {
            warmEvents.push('closeContext');
          },
        };
      },
    };

    const warmPassRes = await runSingleCapturePass(
      fakeWarmBrowser,
      { url: 'https://app.test/dashboard', viewportWidth: 1440, viewportHeight: 900, network: 'none', cpuThrottle: 1 },
      null,
      true
    );
    assert.deepEqual(warmEvents, [
      'newPage:1',
      'cacheDisabled:1:false',
      'goto:1:https://app.test/dashboard',
      'closePage:1',
      'newPage:2',
      'cacheDisabled:2:false',
      'goto:2:https://app.test/dashboard',
      'closeContext',
    ]);
    assert.equal(warmPassRes.metrics.jsTransferBytes, 32768);
    assert.equal(warmPassRes.metrics.firstWindowMaxJsChunkBytes, 32768);

    // 3. runLeakCycles loads opts.url once, uses SPA navigation inside cycles, and respects budget.heapLeak
    const leakGotos = [];
    const spaNavCalls = [];
    let gcCycle = 0;
    const fakeLeakBrowser = {
      async newContext() {
        return {
          async newPage() {
            let currentUrl = 'about:blank';
            let hasDocToken = false;
            const pageListeners = new Map();
            return {
              url: () => currentUrl,
              on(evt, fn) {
                if (!pageListeners.has(evt)) pageListeners.set(evt, []);
                pageListeners.get(evt).push(fn);
              },
              async goto(url) {
                leakGotos.push(url);
                currentUrl = url;
                hasDocToken = false;
              },
              async waitForLoadState() {},
              async waitForTimeout() {},
              async evaluate(fn, arg) {
                const src = String(fn);
                if (src.includes('__vitalsProbeSpaDocToken = Symbol')) {
                  hasDocToken = true;
                  return undefined;
                }
                if (src.includes('Boolean(window.__vitalsProbeSpaDocToken)')) {
                  return hasDocToken;
                }
                if (arg && arg.targetHref) {
                  spaNavCalls.push(arg.targetHref);
                  currentUrl = arg.targetHref;
                  return 'history-pushstate';
                }
                return undefined;
              },
            };
          },
          async newCDPSession() {
            return {
              async send(cmd) {
                if (cmd === 'HeapProfiler.collectGarbage') gcCycle += 1;
                if (cmd === 'Performance.getMetrics') {
                  return {
                    metrics: [
                      { name: 'JSHeapUsedSize', value: 10_000_000 + gcCycle * 500_000 },
                      { name: 'Nodes', value: 500 + gcCycle * 10 },
                      { name: 'JSEventListeners', value: 100 + gcCycle * 5 },
                    ],
                  };
                }
                return {};
              },
            };
          },
          async close() {},
        };
      },
    };

    const leakRes = await runLeakCycles(
      fakeLeakBrowser,
      {
        url: 'https://app.test/dashboard',
        leakAltUrl: 'https://app.test/settings',
        leakCycles: 3,
        viewportWidth: 1440,
        viewportHeight: 900,
      },
      { heapLeak: { maxHeapGrowthPct: 50, failOnMonotonicNodes: false, failOnMonotonicListeners: false } }
    );
    assert.deepEqual(leakGotos, ['https://app.test/dashboard']);
    assert.equal(spaNavCalls.length, 6);
    assert.equal(leakRes.fullDocumentReloads, 0);
    assert.equal(leakRes.monotonicNodes, true);
    assert.equal(leakRes.monotonicListeners, true);
    assert.equal(leakRes.leaked, false);
  });

  it('clips TBT long tasks to [fcpMs, loadEndMs] excluding pre-FCP and post-load interaction tasks', async () => {
    let nowMs = 1500;
    let clicked = false;
    const fakeState = {
      fcpMs: 400,
      lcp: null,
      clsMax: 0,
      longTasks: [
        { startTime: 50, duration: 200 },   // pre-FCP [50, 250] -> 0ms
        { startTime: 350, duration: 170 },  // straddles FCP [350, 520] -> clipped [400, 520] = 120ms -> 70ms
        { startTime: 700, duration: 130 },  // inside load [700, 830] -> 130ms -> 80ms
        { startTime: 1420, duration: 200 }, // straddles loadEnd [1420, 1620] -> clipped [1420, 1500] = 80ms -> 30ms
      ],
      loafs: [],
      interactions: {},
    };

    const fakeBrowser = {
      async newContext() {
        return {
          async newPage() {
            return {
              on() {},
              async addInitScript() {},
              async goto() {},
              async waitForTimeout() {},
              locator() {
                return {
                  first() {
                    return {
                      async click() {
                        clicked = true;
                        nowMs = 2500;
                        // Interaction-induced long task after loadEndMs must not inflate load TBT
                        fakeState.longTasks.push({ startTime: 1700, duration: 400 });
                      },
                    };
                  },
                };
              },
              async evaluate(fn, arg) {
                const prevWindow = globalThis.window;
                const prevDocument = globalThis.document;
                const prevPerformance = globalThis.performance;
                globalThis.window = { __vitalsProbeState: fakeState };
                globalThis.document = { querySelector: () => null };
                globalThis.performance = {
                  now: () => nowMs,
                  getEntriesByType: () => [],
                };
                try {
                  return fn(arg);
                } finally {
                  if (prevWindow === undefined) delete globalThis.window;
                  else globalThis.window = prevWindow;
                  if (prevDocument === undefined) delete globalThis.document;
                  else globalThis.document = prevDocument;
                  if (prevPerformance === undefined) delete globalThis.performance;
                  else globalThis.performance = prevPerformance;
                }
              },
            };
          },
          async newCDPSession() {
            return {
              on() {},
              async send(cmd) {
                if (cmd === 'Performance.getMetrics') return { metrics: [] };
                return {};
              },
            };
          },
          async close() {},
        };
      },
    };

    const res = await runSingleCapturePass(
      fakeBrowser,
      { url: 'https://app.test/dashboard', viewportWidth: 1440, viewportHeight: 900, network: 'none', cpuThrottle: 1 },
      [{ click: '#open-drawer' }],
      false
    );
    assert.equal(clicked, true);
    assert.equal(res.metrics.tbtMs, 180);
  });

  it('excludes document and non-fetch/xhr resource types from apiRequestCount and API anomaly detectors', async () => {
    const nonApiTypes = ['document', 'websocket', 'eventsource', 'ping', 'preflight', 'cspviolationreport'];
    const requests = [
      // Duplicate document navigations + non-API types must be ignored by all API detectors
      { url: 'https://app.test/dashboard', method: 'GET', status: 200, resourceType: 'document', startMs: 100 },
      { url: 'https://app.test/dashboard', method: 'GET', status: 200, resourceType: 'document', startMs: 200 },
      { url: 'https://app.test/missing-page', method: 'GET', status: 404, resourceType: 'document', startMs: 250 },
      ...nonApiTypes.map((type, idx) => ({
        url: `https://app.test/non-api/${idx}`,
        method: 'GET',
        status: 500,
        resourceType: type,
        startMs: 300 + idx * 10,
      })),
      // 7 document iframe loads matching a single route pattern -> must NOT trigger N+1
      ...[1, 2, 3, 4, 5, 6, 7].map((id) => ({
        url: `https://app.test/embed/${id}`,
        method: 'GET',
        status: 200,
        resourceType: 'document',
        startMs: 400 + id * 10,
      })),
      // Real API requests (fetch + xhr) must still be detected
      { url: 'https://api.test/v1/items', method: 'GET', status: 200, resourceType: 'xhr', startMs: 500 },
      { url: 'https://api.test/v1/items', method: 'GET', status: 200, resourceType: 'fetch', startMs: 600 },
      { url: 'https://api.test/v1/forbidden', method: 'GET', status: 403, resourceType: 'xhr', startMs: 650 },
    ];

    const dups = detectDuplicateGets(requests, { windowMs: 1000 });
    assert.equal(dups.length, 1);
    assert.equal(dups[0].url, 'https://api.test/v1/items');

    assert.equal(detectNPlusOne(requests, { maxPatternCount: 5 }).length, 0);

    const failed = detectFailedReads(requests);
    assert.equal(failed.length, 1);
    assert.equal(failed[0].url, 'https://api.test/v1/forbidden');
    assert.equal(failed[0].resourceType, 'xhr');

    // Full capture pass excludes Document/Ping/WebSocket/Script from apiRequestCount
    const fakeBrowser = {
      async newContext() {
        return {
          async newPage() {
            return {
              on() {},
              async addInitScript() {},
              async goto() {
                const cdp = this._cdp;
                const emitReq = (id, type, url) => {
                  cdp.emit('Network.requestWillBeSent', { requestId: id, type, request: { url, method: 'GET' } });
                  cdp.emit('Network.responseReceived', {
                    requestId: id,
                    type,
                    response: { url, status: 200, headers: {}, encodedDataLength: 100 },
                  });
                  cdp.emit('Network.loadingFinished', { requestId: id, encodedDataLength: 100 });
                };
                emitReq('doc-1', 'Document', 'https://app.test/dashboard');
                emitReq('ws-1', 'WebSocket', 'wss://app.test/socket');
                emitReq('ping-1', 'Ping', 'https://app.test/beacon');
                emitReq('preflight-1', 'Preflight', 'https://api.test/v1/data');
                emitReq('script-1', 'Script', 'https://app.test/main.js');
                emitReq('fetch-1', 'Fetch', 'https://api.test/v1/data');
                emitReq('xhr-1', 'XHR', 'https://api.test/v1/profile');
              },
              async waitForTimeout() {},
              async evaluate() {
                return { devBuildDetected: false, ttfbMs: 40, fcpMs: 150, lcpMs: 300, cls: 0, tbtMs: 0, loafCount: 0, maxLoafForcedLayoutMs: 0, topLoafScripts: [] };
              },
            };
          },
          async newCDPSession(page) {
            const cdpListeners = new Map();
            const session = {
              on(evt, fn) {
                if (!cdpListeners.has(evt)) cdpListeners.set(evt, []);
                cdpListeners.get(evt).push(fn);
              },
              emit(evt, payload) {
                for (const fn of cdpListeners.get(evt) ?? []) fn(payload);
              },
              async send(cmd) {
                if (cmd === 'Performance.getMetrics') return { metrics: [] };
                return {};
              },
            };
            page._cdp = session;
            return session;
          },
          async close() {},
        };
      },
    };

    const pass = await runSingleCapturePass(
      fakeBrowser,
      { url: 'https://app.test/dashboard', viewportWidth: 1440, viewportHeight: 900, network: 'none', cpuThrottle: 1 },
      null,
      false
    );
    assert.equal(pass.metrics.apiRequestCount, 2);
  });

  it('invokes page.clock.runFor (not fastForward) in runHiddenPollCheck and counts only hidden API ticks', async () => {
    const clockCalls = [];
    const fakeBrowser = {
      async newContext() {
        return {
          async newPage() {
            const listeners = new Map();
            const emitRequest = (resourceType) => {
              for (const fn of listeners.get('request') ?? []) {
                fn({ resourceType: () => resourceType });
              }
            };
            return {
              on(evt, fn) {
                if (!listeners.has(evt)) listeners.set(evt, []);
                listeners.get(evt).push(fn);
              },
              clock: {
                async install() {
                  clockCalls.push('install');
                },
                async runFor(ms) {
                  clockCalls.push(`runFor:${ms}`);
                  if (ms === 2000) {
                    // Visible boot request before hidden phase -> must not count
                    emitRequest('fetch');
                  } else {
                    // Simulate recurring interval ticks + non-API traffic during hidden window
                    emitRequest('fetch');
                    emitRequest('fetch');
                    emitRequest('fetch');
                    emitRequest('xhr');
                    emitRequest('document');
                    emitRequest('ping');
                    emitRequest('websocket');
                  }
                },
                async fastForward() {
                  assert.fail('runHiddenPollCheck must use page.clock.runFor, not page.clock.fastForward');
                },
              },
              async goto() {},
              async evaluate() {},
            };
          },
          async close() {},
        };
      },
    };

    const hiddenCount = await runHiddenPollCheck(fakeBrowser, {
      url: 'https://app.test/dashboard',
      viewportWidth: 1440,
      viewportHeight: 900,
      checkHiddenPoll: 65000,
    });
    assert.deepEqual(clockCalls, ['install', 'runFor:2000', 'runFor:65000']);
    assert.equal(hiddenCount, 4);
  });
});

describe('vitals-probe.mjs CLI subprocess tests', () => {
  it('supports --help (0), bad args (2), compare pass (0), compare regression (1), and symlinked execution', () => {
    withTempDir((dir) => {
      const linkBin = join(dir, 'vitals-probe-link.mjs');
      symlinkSync(SCRIPT_PATH, linkBin);

      const helpRes = spawnSync(process.execPath, [linkBin, '--help'], { encoding: 'utf8' });
      assert.equal(helpRes.status, 0);
      assert.match(helpRes.stdout, /vitals-probe\.mjs/);

      const badRes = spawnSync(process.execPath, [linkBin, 'bogus'], { encoding: 'utf8' });
      assert.equal(badRes.status, 2);

      const beforePath = join(dir, 'before.json');
      const afterGoodPath = join(dir, 'after-good.json');
      const afterBadPath = join(dir, 'after-bad.json');

      writeFileSync(
        beforePath,
        JSON.stringify({ schemaVersion: 1, medians: { lcpMs: 2000, inpMs: 140, cls: 0.01, tbtMs: 120 } })
      );
      writeFileSync(
        afterGoodPath,
        JSON.stringify({ schemaVersion: 1, medians: { lcpMs: 1650, inpMs: 110, cls: 0.0, tbtMs: 90 } })
      );
      writeFileSync(
        afterBadPath,
        JSON.stringify({ schemaVersion: 1, medians: { lcpMs: 2600, inpMs: 220, cls: 0.08, tbtMs: 260 } })
      );

      const passRes = spawnSync(
        process.execPath,
        [linkBin, 'compare', '--before', beforePath, '--after', afterGoodPath, '--budget', TEMPLATE_BUDGET_PATH, '--json'],
        { encoding: 'utf8' }
      );
      assert.equal(passRes.status, 0, passRes.stderr);
      const passJson = JSON.parse(passRes.stdout);
      assert.equal(passJson.schemaVersion, 1);
      assert.equal(passJson.status, 'improved');

      const regRes = spawnSync(
        process.execPath,
        [linkBin, 'compare', '--before', beforePath, '--after', afterBadPath, '--budget', TEMPLATE_BUDGET_PATH, '--json'],
        { encoding: 'utf8' }
      );
      assert.equal(regRes.status, 1, regRes.stderr);
      const regJson = JSON.parse(regRes.stdout);
      assert.equal(regJson.status, 'regressed');
      assert.ok(regJson.regressions.length >= 1);
    });

    assert.throws(() => parseArgs(['capture', '--runs', '0']));
  });
});
