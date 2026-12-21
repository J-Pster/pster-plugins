import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import {
  analyzeBundle,
  applyBaseline,
  checkAngularJsonStyles,
  checkBrokenDeferSplits,
  diffBundleReports,
  findShortestRetainChain,
  parseArgs,
  parseModulepreloadLinks,
} from '../skills/frontend-performance/scripts/bundle-audit.mjs';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = resolve(THIS_DIR, '../skills/frontend-performance/scripts/bundle-audit.mjs');

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-audit-test-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function buildSyntheticFixture(rootDir) {
  const distDir = join(rootDir, 'dist', 'app', 'browser');
  mkdirSync(distDir, { recursive: true });
  mkdirSync(join(rootDir, 'src', 'app'), { recursive: true });

  const mainJs = 'console.log("main-boot");\n' + 'const a = "hello world repeated";\n'.repeat(60);
  const sharedJs = 'export const shared = "shared-module";\n' + 'export const pad = "abc123";\n'.repeat(80);
  const cjsChunkJs = 'export const cjsMod = "legacy-cjs";\n'.repeat(40);
  const lazyJs = 'export const lazyFeature = "lazy-chunk";\n' + 'export const data = "zzzz";\n'.repeat(200);
  const stylesCss = 'body { margin: 0; font-family: sans-serif; }\n'.repeat(15);

  writeFileSync(join(distDir, 'main-AAA.js'), mainJs, 'utf8');
  writeFileSync(join(distDir, 'chunk-SHARED.js'), sharedJs, 'utf8');
  writeFileSync(join(distDir, 'chunk-CJS.js'), cjsChunkJs, 'utf8');
  writeFileSync(join(distDir, 'chunk-LAZY.js'), lazyJs, 'utf8');
  writeFileSync(join(distDir, 'styles-BBB.css'), stylesCss, 'utf8');
  writeFileSync(
    join(distDir, 'index.html'),
    `<!doctype html><html><head>
      <link rel="stylesheet" href="styles-BBB.css">
      <link rel="modulepreload" href="chunk-SHARED.js">
    </head><body><script type="module" src="main-AAA.js"></script></body></html>`,
    'utf8'
  );

  // angular.json with one eager vendor CSS (should flag) and one lazy CSS + allowed fontsource (should pass)
  writeFileSync(
    join(rootDir, 'angular.json'),
    JSON.stringify(
      {
        projects: {
          app: {
            architect: {
              build: {
                options: {
                  styles: [
                    'src/styles.scss',
                    'node_modules/leaflet/dist/leaflet.css',
                    { input: 'node_modules/driver.js/dist/driver.css', bundleName: 'lazy-driver', inject: false },
                    'node_modules/@fontsource/inter/400.css',
                  ],
                },
              },
            },
          },
        },
      },
      null,
      2
    ),
    'utf8'
  );

  // @defer component leaked into initial inputs -> broken-defer-split
  writeFileSync(
    join(rootDir, 'src', 'app', 'heavy-chart.component.ts'),
    `@Component({ selector: 'app-heavy-chart', template: '' })\nexport class HeavyChartComponent {}`,
    'utf8'
  );
  writeFileSync(
    join(rootDir, 'src', 'app', 'dashboard.component.html'),
    `@defer (on viewport) { <app-heavy-chart /> } @placeholder { <div style="height:200px"></div> }`,
    'utf8'
  );

  const metafile = {
    inputs: {
      'src/main.ts': {
        bytes: 120,
        format: 'esm',
        imports: [
          { path: 'src/app/app.ts', kind: 'import-statement' },
          { path: 'src/app/lazy-page.ts', kind: 'dynamic-import' },
        ],
      },
      'src/app/app.ts': {
        bytes: 200,
        format: 'esm',
        imports: [
          { path: 'src/app/sync.service.ts', kind: 'import-statement' },
          { path: 'src/app/heavy-chart.component.ts', kind: 'import-statement' },
          { path: 'node_modules/lodash/index.js', kind: 'require-call' },
          { path: 'node_modules/tslib/tslib.es6.js', kind: 'import-statement' },
        ],
      },
      'src/app/sync.service.ts': {
        bytes: 180,
        format: 'esm',
        imports: [{ path: 'node_modules/aws-amplify/dist/esm/index.mjs', kind: 'import-statement' }],
      },
      'src/app/heavy-chart.component.ts': {
        bytes: 150,
        format: 'esm',
        imports: [],
      },
      'node_modules/aws-amplify/dist/esm/index.mjs': {
        bytes: 50000,
        format: 'esm',
        imports: [{ path: 'node_modules/aws-amplify/node_modules/tslib/tslib.es6.js', kind: 'import-statement' }],
      },
      'node_modules/lodash/index.js': {
        bytes: 24000,
        format: 'cjs',
        imports: [],
      },
      'node_modules/tslib/tslib.es6.js': {
        bytes: 4000,
        format: 'esm',
        imports: [],
      },
      'node_modules/aws-amplify/node_modules/tslib/tslib.es6.js': {
        bytes: 3500,
        format: 'esm',
        imports: [],
      },
      'src/app/lazy-page.ts': {
        bytes: 300,
        format: 'esm',
        imports: [{ path: 'node_modules/jspdf/dist/jspdf.es.min.js', kind: 'import-statement' }],
      },
      'node_modules/jspdf/dist/jspdf.es.min.js': {
        bytes: 80000,
        format: 'esm',
        imports: [],
      },
    },
    outputs: {
      'browser/main-AAA.js': {
        bytes: Buffer.byteLength(mainJs),
        entryPoint: 'src/main.ts',
        imports: [
          { path: 'chunk-SHARED.js', kind: 'import-statement' },
          { path: 'chunk-CJS.js', kind: 'import-statement' },
          { path: 'chunk-LAZY.js', kind: 'dynamic-import' },
        ],
        inputs: {
          'src/main.ts': { bytesInOutput: 100 },
          'src/app/app.ts': { bytesInOutput: 180 },
          'src/app/heavy-chart.component.ts': { bytesInOutput: 140 },
          'node_modules/tslib/tslib.es6.js': { bytesInOutput: 2000 },
        },
      },
      'browser/chunk-SHARED.js': {
        bytes: Buffer.byteLength(sharedJs),
        imports: [],
        inputs: {
          'src/app/sync.service.ts': { bytesInOutput: 160 },
          'node_modules/aws-amplify/dist/esm/index.mjs': { bytesInOutput: 45000 },
          'node_modules/aws-amplify/node_modules/tslib/tslib.es6.js': { bytesInOutput: 1800 },
        },
      },
      'browser/chunk-CJS.js': {
        bytes: Buffer.byteLength(cjsChunkJs),
        imports: [],
        inputs: {
          'node_modules/lodash/index.js': { bytesInOutput: 22000 },
        },
      },
      'browser/chunk-LAZY.js': {
        bytes: Buffer.byteLength(lazyJs),
        entryPoint: 'src/app/lazy-page.ts',
        imports: [],
        inputs: {
          'src/app/lazy-page.ts': { bytesInOutput: 250 },
          'node_modules/jspdf/dist/jspdf.es.min.js': { bytesInOutput: 75000 },
        },
      },
      'browser/styles-BBB.css': {
        bytes: Buffer.byteLength(stylesCss),
        imports: [],
        inputs: {},
      },
    },
  };

  const statsPath = join(rootDir, 'dist', 'app', 'stats.json');
  writeFileSync(statsPath, JSON.stringify(metafile, null, 2), 'utf8');

  const expectedInitialRaw =
    Buffer.byteLength(mainJs) + Buffer.byteLength(sharedJs) + Buffer.byteLength(cjsChunkJs);
  const expectedInitialGz =
    zlib.gzipSync(Buffer.from(mainJs), { level: 9 }).length +
    zlib.gzipSync(Buffer.from(sharedJs), { level: 9 }).length +
    zlib.gzipSync(Buffer.from(cjsChunkJs), { level: 9 }).length;

  return { statsPath, distDir, metafile, expectedInitialRaw, expectedInitialGz };
}

describe('bundle-audit.mjs core analysis, BFS retain-chain, findings, baseline & diff', () => {
  it('computes exact raw/gzip/brotli closures, modulepreload fan-out, retain-chains, CJS, duplicates, CSS, and broken @defer', () => {
    withTempDir((dir) => {
      const { distDir, metafile, expectedInitialRaw, expectedInitialGz } = buildSyntheticFixture(dir);

      const report = analyzeBundle(metafile, {
        distDir,
        rootDir: dir,
        statsFile: 'dist/app/stats.json',
        maxInitialFiles: 2,
        tracePkgs: ['aws-amplify', 'jspdf'],
      });

      // Exact initial closure math
      assert.equal(report.schemaVersion, 1);
      assert.equal(report.initial.js.files, 3);
      assert.equal(report.initial.js.rawBytes, expectedInitialRaw);
      assert.equal(report.initial.js.gzipBytes, expectedInitialGz);
      assert.ok(report.initial.js.brotliBytes > 0 && report.initial.js.brotliBytes < expectedInitialRaw);
      assert.equal(report.initial.js.compressionMeasured, true);

      // Modulepreload check (main-AAA.js via <script> + chunk-SHARED.js via <link modulepreload>; chunk-CJS.js unpreloaded)
      assert.equal(report.initial.js.modulepreloaded, 1);
      assert.equal(report.initial.js.unpreloadedInitialFiles, 1);
      assert.ok(report.findings.some((f) => f.rule === 'initial-module-fanout' && f.files === 3));

      // Shortest BFS retain-chain stops at dynamic-import
      const amplifyChain = findShortestRetainChain(metafile, 'aws-amplify');
      assert.deepEqual(amplifyChain, [
        'src/main.ts',
        'src/app/app.ts',
        'src/app/sync.service.ts',
        'node_modules/aws-amplify/dist/esm/index.mjs',
      ]);
      // jspdf is ONLY behind dynamic-import -> null from static BFS
      assert.equal(findShortestRetainChain(metafile, 'jspdf'), null);

      // Forbidden initial dependency
      const forb = report.findings.find((f) => f.rule === 'forbidden-initial-dep' && f.package === 'aws-amplify');
      assert.ok(forb);
      assert.equal(forb.severity, 'P0');
      assert.deepEqual(forb.retainChain, amplifyChain);

      // CommonJS bailout with retain-chain
      const cjs = report.findings.find((f) => f.rule === 'cjs-in-initial' && f.package === 'lodash');
      assert.ok(cjs);
      assert.equal(cjs.severity, 'P1');
      assert.deepEqual(cjs.retainChain, ['src/main.ts', 'src/app/app.ts', 'node_modules/lodash/index.js']);

      // Duplicate package (`tslib` in root + nested under aws-amplify)
      const dup = report.findings.find((f) => f.rule === 'duplicate-package' && f.package === 'tslib');
      assert.ok(dup);
      assert.equal(dup.copyCount, 2);
      assert.equal(dup.wastedBytes, 1800);

      // Non-lazy vendor CSS in angular.json
      const cssFindings = report.findings.filter((f) => f.rule === 'non-lazy-global-css');
      assert.equal(cssFindings.length, 1);
      assert.equal(cssFindings[0].entry, 'node_modules/leaflet/dist/leaflet.css');

      // Broken @defer split
      const brokenDefer = report.findings.find((f) => f.rule === 'broken-defer-split');
      assert.ok(brokenDefer);
      assert.equal(brokenDefer.component, 'HeavyChartComponent');
      assert.equal(brokenDefer.file, 'src/app/heavy-chart.component.ts');

      // Lazy closure excludes initial chunks
      assert.equal(report.lazyChunks.length, 1);
      assert.equal(report.lazyChunks[0].entry, 'src/app/lazy-page.ts');
      assert.equal(report.lazyChunks[0].closureFiles, 1);
    });
  });

  it('parses modulepreload links and checks angular.json objects directly', () => {
    const parsed = parseModulepreloadLinks(
      '<link rel="modulepreload" href="/a.js"><link rel="stylesheet" href="styles.css"><script src="main.js"></script>'
    );
    assert.deepEqual(parsed.preloads, ['a.js']);
    assert.deepEqual(parsed.stylesheets, ['styles.css']);
    assert.deepEqual(parsed.scripts, ['main.js']);

    const css = checkAngularJsonStyles({
      projects: {
        web: {
          root: 'apps/web',
          sourceRoot: 'apps/web/src',
          architect: {
            build: {
              options: {
                styles: [
                  'apps/web/src/styles.scss',
                  'projects/admin/src/styles.scss',
                  'libs/ui/theme.scss',
                  'packages/portal/src/app.scss',
                  'node_modules/quill/dist/quill.snow.css',
                  'node_modules/pkg/src/theme.scss',
                ],
              },
            },
          },
        },
        custom: {
          root: 'custom-app',
          sourceRoot: 'custom-app/styles-root',
          architect: {
            build: {
              options: {
                styles: ['custom-app/styles-root/main.scss', 'custom-app/global.css'],
              },
            },
          },
        },
      },
    });
    assert.equal(css.length, 2);
    assert.deepEqual(
      css.map((f) => f.entry).sort(),
      ['node_modules/pkg/src/theme.scss', 'node_modules/quill/dist/quill.snow.css']
    );
  });

  it('enforces shrink-only baseline ratchet and computes before/after delta diffs', () => {
    const beforeReport = {
      schemaVersion: 1,
      tool: 'bundle-audit',
      initial: {
        js: { files: 10, rawBytes: 200000, gzipBytes: 60000, brotliBytes: 50000 },
        css: { files: 1, rawBytes: 10000, gzipBytes: 3000, brotliBytes: 2500 },
        topPackages: [{ package: 'aws-amplify', rawBytes: 100000 }],
      },
      lazyChunks: [{ entry: 'src/app/pdf.ts', output: 'chunk-PDF.js', rawBytes: 80000, gzipBytes: 25000 }],
      findings: [{ rule: 'forbidden-initial-dep', package: 'aws-amplify' }],
    };

    // Write initial baseline with 10% headroom -> 66000; empty unlisted bucket defaults to 20 kB (listedMinGz)
    const created = applyBaseline(beforeReport, null, { writeBaseline: true, headroom: 10 });
    assert.equal(created.refused.length, 0);
    assert.equal(created.nextBaseline.initial.maxGzip, 66000);
    assert.equal(created.nextBaseline.unlisted.maxGzip, 20480);

    // Adding a new small lazy chunk (< 20 kB) passes check mode and shrinks unlisted cap on --write-baseline
    const withSmallLazy = structuredClone(beforeReport);
    withSmallLazy.lazyChunks.push({
      entry: 'src/app/small-defer.ts',
      output: 'chunk-SMALL.js',
      rawBytes: 30000,
      gzipBytes: 12000,
    });
    const smallCheck = applyBaseline(withSmallLazy, created.nextBaseline, { writeBaseline: false });
    assert.equal(smallCheck.findings.length, 0);
    const smallUpdated = applyBaseline(withSmallLazy, created.nextBaseline, { writeBaseline: true, headroom: 10 });
    assert.equal(smallUpdated.refused.length, 0);
    assert.equal(smallUpdated.nextBaseline.unlisted.maxGzip, Math.ceil(12000 * 1.1));

    // When unlisted bucket becomes empty again, preserve existing unlisted cap instead of writing 0
    const preservedEmptyUnlisted = applyBaseline(beforeReport, smallUpdated.nextBaseline, {
      writeBaseline: true,
      headroom: 10,
    });
    assert.equal(preservedEmptyUnlisted.refused.length, 0);
    assert.equal(preservedEmptyUnlisted.nextBaseline.unlisted.maxGzip, Math.ceil(12000 * 1.1));

    // Regressed candidate exceeds baseline and is refused on --write-baseline without --force-raise
    const regressed = structuredClone(beforeReport);
    regressed.initial.js.gzipBytes = 75000;
    const checkFail = applyBaseline(regressed, created.nextBaseline, { writeBaseline: false });
    assert.ok(checkFail.findings.some((f) => f.rule === 'baseline-initial-exceeded'));

    const refused = applyBaseline(regressed, created.nextBaseline, { writeBaseline: true, forceRaise: false });
    assert.equal(refused.refused.length, 1);
    assert.ok(refused.findings.some((f) => f.rule === 'baseline-raise-refused'));

    // --force-raise allows updating cap
    const forced = applyBaseline(regressed, created.nextBaseline, { writeBaseline: true, forceRaise: true, headroom: 10 });
    assert.equal(forced.refused.length, 0);
    assert.equal(forced.nextBaseline.initial.maxGzip, 82500);

    // Brand-new oversized lazy route exceeding existing.unlisted.maxGzip must be refused without --force-raise
    const baselineWithUnlisted = {
      ...created.nextBaseline,
      unlisted: { maxGzip: 20000 },
    };
    const withNewOversizedRoute = structuredClone(beforeReport);
    withNewOversizedRoute.lazyChunks.push({
      entry: 'src/app/new-heavy.ts',
      output: 'chunk-HEAVY.js',
      rawBytes: 120000,
      gzipBytes: 42000,
    });
    const refusedNewRoute = applyBaseline(withNewOversizedRoute, baselineWithUnlisted, {
      writeBaseline: true,
      forceRaise: false,
      headroom: 10,
    });
    assert.equal(refusedNewRoute.refused.length, 1);
    assert.equal(refusedNewRoute.refused[0].entry, 'src/app/new-heavy.ts');
    assert.equal(refusedNewRoute.refused[0].existingCap, 20000);
    assert.ok(refusedNewRoute.findings.some((f) => f.rule === 'baseline-raise-refused'));

    // With --force-raise, the new oversized lazy route is accepted
    const forcedNewRoute = applyBaseline(withNewOversizedRoute, baselineWithUnlisted, {
      writeBaseline: true,
      forceRaise: true,
      headroom: 10,
    });
    assert.equal(forcedNewRoute.refused.length, 0);
    assert.equal(forcedNewRoute.nextBaseline.routes['src/app/new-heavy.ts'].maxGzip, Math.ceil(42000 * 1.1));

    // Improved candidate diff
    const improved = {
      schemaVersion: 1,
      tool: 'bundle-audit',
      initial: {
        js: { files: 4, rawBytes: 90000, gzipBytes: 30000, brotliBytes: 24000 },
        css: { files: 1, rawBytes: 10000, gzipBytes: 3000, brotliBytes: 2500 },
        topPackages: [],
      },
      lazyChunks: [
        { entry: 'src/app/pdf.ts', output: 'chunk-PDF.js', rawBytes: 80000, gzipBytes: 25000 },
        { entry: 'src/app/sync.ts', output: 'chunk-SYNC.js', rawBytes: 100000, gzipBytes: 30000 },
      ],
      findings: [],
    };
    const diff = diffBundleReports(beforeReport, improved);
    assert.equal(diff.status, 'improved');
    assert.equal(diff.initialJs.deltaGzip, -30000);
    assert.equal(diff.initialJs.deltaFiles, -6);
    assert.deepEqual(diff.removedForbiddenDeps, ['aws-amplify']);
    assert.equal(diff.addedLazyChunks.length, 1);
  });

  it('handles CLI exit codes 0, 1, 2 and symlinked invocation', () => {
    withTempDir((dir) => {
      const { statsPath, distDir } = buildSyntheticFixture(dir);
      const linkBin = join(dir, 'bundle-audit-link.mjs');
      symlinkSync(SCRIPT_PATH, linkBin);

      // --help -> 0
      const helpRes = spawnSync(process.execPath, [linkBin, '--help'], { encoding: 'utf8' });
      assert.equal(helpRes.status, 0);
      assert.match(helpRes.stdout, /bundle-audit\.mjs/);

      // Missing stats -> 2
      const missingRes = spawnSync(process.execPath, [linkBin, '--stats', join(dir, 'nope.json')], {
        encoding: 'utf8',
      });
      assert.equal(missingRes.status, 2);

      // Fixture has P0 forbidden-initial-dep -> exit 1 by default
      const failRes = spawnSync(
        process.execPath,
        [linkBin, '--root', dir, '--stats', statsPath, '--dist', distDir, '--json'],
        { encoding: 'utf8' }
      );
      assert.equal(failRes.status, 1, failRes.stderr);
      const failJson = JSON.parse(failRes.stdout);
      assert.equal(failJson.schemaVersion, 1);
      assert.equal(failJson.exitCode, 1);

      // --fail-on never -> exit 0
      const passRes = spawnSync(
        process.execPath,
        [linkBin, '--root', dir, '--stats', statsPath, '--dist', distDir, '--fail-on', 'never', '--json'],
        { encoding: 'utf8' }
      );
      assert.equal(passRes.status, 0, passRes.stderr);

      // config.failOn is honored when --fail-on is omitted, and CLI --fail-on overrides it
      assert.equal(parseArgs([]).failOn, null);
      const cfgPath = join(dir, 'bundle-config.json');
      writeFileSync(cfgPath, JSON.stringify({ failOn: 'never' }), 'utf8');
      const cfgPassRes = spawnSync(
        process.execPath,
        [linkBin, '--root', dir, '--stats', statsPath, '--dist', distDir, '--config', cfgPath, '--json'],
        { encoding: 'utf8' }
      );
      assert.equal(cfgPassRes.status, 0, cfgPassRes.stderr);
      const cliOverrideRes = spawnSync(
        process.execPath,
        [linkBin, '--root', dir, '--stats', statsPath, '--dist', distDir, '--config', cfgPath, '--fail-on', 'p0', '--json'],
        { encoding: 'utf8' }
      );
      assert.equal(cliOverrideRes.status, 1, cliOverrideRes.stderr);

      // --before / --after CLI diff mode
      const beforePath = join(dir, 'before.json');
      const afterPath = join(dir, 'after.json');
      writeFileSync(beforePath, failRes.stdout, 'utf8');
      writeFileSync(afterPath, failRes.stdout, 'utf8');
      const diffRes = spawnSync(
        process.execPath,
        [linkBin, '--before', beforePath, '--after', afterPath, '--fail-on', 'never', '--json'],
        { encoding: 'utf8' }
      );
      assert.equal(diffRes.status, 0, diffRes.stderr);
      const diffJson = JSON.parse(diffRes.stdout);
      assert.equal(diffJson.diff.status, 'neutral');
      assert.equal(diffJson.diff.initialJs.deltaGzip, 0);
    });

    assert.throws(() => parseArgs(['--unknown-flag']));
  });

  it('avoids false positives on shared eager primitives in @defer, parses nested @Component metadata, and strips HTML comments', () => {
    withTempDir((dir) => {
      const appDir = join(dir, 'src', 'app');
      mkdirSync(appDir, { recursive: true });

      // Shared UI primitive used eagerly in initial shell and cleanly deferred by dashboard host
      writeFileSync(
        join(appDir, 'card.component.ts'),
        `@Component({ selector: 'app-card', template: '' })\nexport class CardComponent {}`,
        'utf8'
      );
      // Shared UI primitive used both outside and inside @defer in the same host template
      writeFileSync(
        join(appDir, 'button.component.ts'),
        `@Component({ selector: 'app-button', template: '' })\nexport class ButtonComponent {}`,
        'utf8'
      );
      // Shared primitive referenced from an unmapped template that still has a dynamic-import edge in metafile
      writeFileSync(
        join(appDir, 'icon.component.ts'),
        `@Component({ selector: 'app-icon', template: '' })\nexport class IconComponent {}`,
        'utf8'
      );
      // Commented-out component inside @defer and inside commented-out @defer
      writeFileSync(
        join(appDir, 'commented.component.ts'),
        `@Component({ selector: 'app-commented', template: '' })\nexport class CommentedComponent {}`,
        'utf8'
      );
      // Actually leaked component whose @Component has nested `})` providers BEFORE `selector`
      writeFileSync(
        join(appDir, 'leaked-chart.component.ts'),
        `@Component({
          standalone: true,
          providers: [provideChart({ responsive: true, selector: 'app-nested-fake' })],
          selector: 'app-leaked-chart',
          template: '',
        })
        export class LeakedChartComponent {}`,
        'utf8'
      );
      // Cleanly deferred component not in initial inputs
      writeFileSync(
        join(appDir, 'lazy-widget.component.ts'),
        `@Component({ selector: 'app-lazy-widget', template: '' })\nexport class LazyWidgetComponent {}`,
        'utf8'
      );
      // Host component
      writeFileSync(
        join(appDir, 'dashboard.component.ts'),
        `@Component({
          providers: [provideDashboard({ templateUrl: './wrong.html' })],
          selector: 'app-dashboard',
          templateUrl: './dashboard.component.html',
        })
        export class DashboardComponent {}`,
        'utf8'
      );
      writeFileSync(
        join(appDir, 'dashboard.component.html'),
        `<app-button>Save</app-button>
        <!-- @defer (on viewport) { <app-commented /> } -->
        @defer (on viewport) {
          <!-- <app-commented /> -->
          <app-card>
            <app-button>Refresh</app-button>
            <app-leaked-chart />
            <app-lazy-widget />
          </app-card>
        } @placeholder {
          <div>Loading...</div>
        }`,
        'utf8'
      );
      // Unmapped template (no matching .ts) referencing app-icon which has a dynamic-import edge in metafile
      writeFileSync(
        join(appDir, 'orphan.component.html'),
        `@defer (on idle) { <app-icon /> }`,
        'utf8'
      );

      const metafile = {
        inputs: {
          'src/main.ts': {
            imports: [{ path: 'src/app/app.ts', kind: 'import-statement' }],
          },
          'src/app/app.ts': {
            imports: [
              { path: 'src/app/card.component.ts', kind: 'import-statement' },
              { path: 'src/app/icon.component.ts', kind: 'import-statement' },
              { path: 'src/app/commented.component.ts', kind: 'import-statement' },
              { path: 'src/app/dashboard.component.ts', kind: 'import-statement' },
              { path: 'src/app/lazy-host.ts', kind: 'dynamic-import' },
            ],
          },
          'src/app/dashboard.component.ts': {
            imports: [
              { path: 'src/app/card.component.ts', kind: 'dynamic-import' },
              { path: 'src/app/lazy-widget.component.ts', kind: 'dynamic-import' },
              { path: 'src/app/button.component.ts', kind: 'import-statement' },
              { path: 'src/app/commented.component.ts', kind: 'import-statement' },
              { path: 'src/app/leaked-chart.component.ts', kind: 'import-statement' },
            ],
          },
          'src/app/lazy-host.ts': {
            imports: [{ path: 'src/app/icon.component.ts', kind: 'dynamic-import' }],
          },
          'src/app/card.component.ts': { imports: [] },
          'src/app/button.component.ts': { imports: [] },
          'src/app/icon.component.ts': { imports: [] },
          'src/app/commented.component.ts': { imports: [] },
          'src/app/leaked-chart.component.ts': { imports: [] },
          'src/app/lazy-widget.component.ts': { imports: [] },
        },
        outputs: {},
      };

      const initialInputPaths = new Set([
        'src/main.ts',
        'src/app/app.ts',
        'src/app/dashboard.component.ts',
        'src/app/card.component.ts',
        'src/app/button.component.ts',
        'src/app/icon.component.ts',
        'src/app/commented.component.ts',
        'src/app/leaked-chart.component.ts',
      ]);

      const findings = checkBrokenDeferSplits(dir, metafile, initialInputPaths, ['src/main.ts']);
      assert.equal(findings.length, 1);
      assert.equal(findings[0].component, 'LeakedChartComponent');
      assert.equal(findings[0].selector, 'app-leaked-chart');
      assert.equal(findings[0].file, 'src/app/leaked-chart.component.ts');
      assert.deepEqual(findings[0].retainChain, [
        'src/main.ts',
        'src/app/app.ts',
        'src/app/dashboard.component.ts',
        'src/app/leaked-chart.component.ts',
      ]);
    });
  });
});
