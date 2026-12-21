import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  BUILTIN_LAZY_BOUNDARIES,
  detectFrontendStack,
  parseArgs,
  RULES,
  scanFileContent,
  scanProject,
} from '../skills/frontend-performance/scripts/perf-scan.mjs';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = resolve(THIS_DIR, '../skills/frontend-performance/scripts/perf-scan.mjs');

const ZONE_STACK = { frameworks: ['angular'], angularVersion: '19.2.0', isZoneless: false };
const ZONELESS_STACK = { frameworks: ['angular'], angularVersion: '20.3.36', isZoneless: true };

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'perf-scan-test-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
}

function ruleHits(filePath, content, ruleId, opts = {}) {
  return scanFileContent(filePath, content, {
    stack: ZONE_STACK,
    rules: [ruleId],
    ...opts,
  }).filter((f) => f.rule === ruleId);
}

describe('perf-scan.mjs rule catalog & positive/negative controls for all 25 rules', () => {
  it('exports all 25 rules and 14 built-in lazy boundaries', () => {
    assert.equal(Object.keys(RULES).length, 25);
    assert.equal(BUILTIN_LAZY_BOUNDARIES.length, 14);
  });

  const CASES = [
    {
      rule: 'angular-effect-router-navigate',
      file: 'src/app/nav.component.ts',
      bad: `
        effect(() => {
          const tab = this.activeTab();
          this.router.navigate(['/dashboard'], { queryParams: { tab } });
        });
      `,
      good: `
        effect(() => {
          const tab = this.activeTab();
          if (this.router.url.includes(tab)) return;
          this.router.navigate(['/dashboard'], { queryParams: { tab } });
        });
        effect(() => {
          const id = this.selectedId();
          untracked(() => this.router.navigateByUrl('/items/' + id));
        });
      `,
    },
    {
      rule: 'lazy-boundary-violation',
      file: 'src/app/features/dashboard/dashboard.component.ts',
      bad: `import * as Sentry from '@sentry/angular';\nexport const x = Sentry;`,
      good: `import type { Event } from '@sentry/angular';\nexport async function load() { return import('@sentry/angular'); }\nexport type E = Event;`,
    },
    {
      rule: 'angular-missing-onpush',
      file: 'src/app/a.component.ts',
      bad: `@Component({ selector: 'app-a', template: '' })\nexport class AComponent {}`,
      good: `@Component({ selector: 'app-a', template: '', changeDetection: ChangeDetectionStrategy.OnPush })\nexport class AComponent {}`,
    },
    {
      rule: 'angular-impure-template-getter',
      file: 'src/app/list.component.ts',
      bad: `
        @Component({
          selector: 'app-list',
          template: '<div>{{ activeItems.length }}</div>',
          changeDetection: ChangeDetectionStrategy.OnPush
        })
        export class ListComponent {
          items = [];
          get activeItems() {
            return this.items.filter((i: any) => i.active);
          }
        }
      `,
      good: `
        @Component({
          selector: 'app-list',
          template: '<div>{{ title }}</div>',
          changeDetection: ChangeDetectionStrategy.OnPush
        })
        export class ListComponent {
          private _title = 'ok';
          get title() {
            return this._title;
          }
        }
      `,
    },
    {
      rule: 'angular-raw-repeating-timer',
      file: 'src/app/features/status.service.ts',
      bad: `
        setInterval(() => this.poll(), 5000);
        const a$ = interval(3000);
        const b$ = timer(0, 10000);
      `,
      expectedCount: 3,
      good: `
        const oneShot$ = timer(500);
        setTimeout(() => this.once(), 200);
      `,
    },
    {
      rule: 'angular-zone-polling-or-raf',
      file: 'src/app/chart.component.ts',
      bad: `
        @Component({ selector: 'app-chart', template: '', changeDetection: ChangeDetectionStrategy.OnPush })
        export class ChartComponent {
          start() { requestAnimationFrame(() => this.draw()); }
        }
      `,
      good: `
        @Component({ selector: 'app-chart', template: '', changeDetection: ChangeDetectionStrategy.OnPush })
        export class ChartComponent {
          start() { this.ngZone.runOutsideAngular(() => requestAnimationFrame(() => this.draw())); }
        }
      `,
    },
    {
      rule: 'angular-high-freq-hostlistener',
      file: 'src/app/scroll.component.ts',
      bad: `
        @Component({ selector: 'app-scroll', template: '', changeDetection: ChangeDetectionStrategy.OnPush })
        export class ScrollComponent {
          @HostListener('window:scroll') onScroll() {}
        }
      `,
      good: `
        @Component({ selector: 'app-scroll', template: '', changeDetection: ChangeDetectionStrategy.OnPush })
        export class ScrollComponent {
          @HostListener('click') onClick() {}
        }
      `,
    },
    {
      rule: 'rxjs-uncleaned-subscribe',
      file: 'src/app/sub.component.ts',
      bad: `
        @Component({ selector: 'app-sub', template: '', changeDetection: ChangeDetectionStrategy.OnPush })
        export class SubComponent {
          ngOnInit() { this.stream$.subscribe((v) => console.log(v)); }
        }
      `,
      good: `
        @Component({ selector: 'app-sub', template: '', changeDetection: ChangeDetectionStrategy.OnPush })
        export class SubComponent {
          ngOnInit() { this.stream$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(); }
        }
      `,
    },
    {
      rule: 'rxjs-share-replay-no-refcount',
      file: 'src/app/data.service.ts',
      bad: `export const s$ = source$.pipe(shareReplay(1));`,
      good: `export const s$ = source$.pipe(shareReplay({ bufferSize: 1, refCount: true }));`,
    },
    {
      rule: 'dom-listener-or-observer-leak',
      file: 'src/app/dom.ts',
      bad: `
        window.addEventListener('resize', onResize);
        const obs = new ResizeObserver(() => {});
      `,
      expectedCount: 2,
      good: `
        const ac = new AbortController();
        window.addEventListener('resize', onResize, { signal: ac.signal });
        window.addEventListener('load', onLoad, { once: true });
        const obs = new ResizeObserver(() => {});
        obs.disconnect();
      `,
    },
    {
      rule: 'dom-layout-thrashing-loop',
      file: 'src/app/layout.ts',
      bad: `
        for (const el of rows) {
          const h = el.getBoundingClientRect().height;
          el.style.minHeight = h + 'px';
        }
      `,
      good: `
        const heights = rows.map((el) => el.getBoundingClientRect().height);
        for (let i = 0; i < rows.length; i++) {
          rows[i].style.minHeight = heights[i] + 'px';
        }
      `,
    },
    {
      rule: 'img-missing-dimensions',
      file: 'src/app/card.component.html',
      bad: `<img src="/a.png" loading="lazy" alt="a" />`,
      good: `<img ngSrc="/a.png" width="320" height="200" alt="a" /><img ngSrc="/b.png" fill alt="b" />`,
    },
    {
      rule: 'angular-template-method-call',
      file: 'src/app/row.component.html',
      bad: `<span>{{ formatStatus(row) }}</span><button [disabled]="canEdit(row.id)">Edit</button>`,
      expectedCount: 2,
      good: `<span>{{ status() }}</span><button [disabled]="isDisabled()" (click)="edit(row.id)">Edit</button>`,
    },
    {
      rule: 'angular-for-track-index',
      file: 'src/app/items.component.html',
      bad: `@for (item of items(); track $index) { <div>{{ item.name }}</div> }`,
      good: `@for (item of items(); track item.id) { <div>{{ item.name }}</div> }`,
    },
    {
      rule: 'angular-legacy-ngfor-no-trackby',
      file: 'src/app/legacy.component.html',
      bad: `<div *ngFor="let item of items">{{ item.name }}</div>`,
      good: `<div *ngFor="let item of items; trackBy: trackById">{{ item.name }}</div>`,
    },
    {
      rule: 'angular-effect-signal-write',
      file: 'src/app/sync.component.ts',
      bad: `
        effect(() => {
          this.derived.set(this.source() + 1);
        });
      `,
      good: `
        effect(() => {
          const cache = new Map<string, number>();
          cache.set('k', this.source());
          headers.set('X-Test', '1');
        });
      `,
    },
    {
      rule: 'angular-ngcomponentoutlet-inline-inputs',
      file: 'src/app/host.component.html',
      bad: `<ng-container *ngComponentOutlet="cmp(); inputs: null" [ngComponentOutletInputs]="{ id: id() }" />`,
      good: `<ng-container [ngComponentOutlet]="cmp()" [ngComponentOutletInputs]="outletInputs()" />`,
    },
    {
      rule: 'angular-defer-missing-placeholder',
      file: 'src/app/dash.component.html',
      bad: `@defer (on viewport) { <app-chart /> }`,
      good: `@defer (on viewport) { <app-chart /> } @placeholder { <div style="height:200px"></div> }\n@defer (when showModal()) { <app-confirm-modal role="dialog" /> }`,
    },
    {
      rule: 'angular-defer-immediate-storm',
      file: 'src/app/storm.component.html',
      bad: `
        @defer (on immediate) { <a-one /> } @placeholder { <div /> }
        @defer (on immediate) { <a-two /> } @placeholder { <div /> }
        @defer (on immediate) { <a-three /> } @placeholder { <div /> }
      `,
      good: `
        @defer (on immediate) { <a-one /> } @placeholder { <div /> }
        @defer (on viewport) { <a-two /> } @placeholder { <div /> }
        @defer (on idle) { <a-three /> } @placeholder { <div /> }
      `,
    },
    {
      rule: 'css-transition-all',
      file: 'src/app/btn.component.scss',
      bad: `.btn { transition: all 200ms ease; }`,
      good: `.btn { transition: transform 150ms ease, opacity 150ms ease; }`,
    },
    {
      rule: 'css-layout-animating-property',
      file: 'src/app/anim.component.scss',
      bad: `
        .box { transition: width 200ms ease; }
        @keyframes slide { from { top: 0; } to { top: 20px; } }
      `,
      expectedCount: 3,
      good: `
        .box { transition: transform 200ms ease, opacity 150ms ease; }
        @keyframes slide { from { transform: translateY(0); } to { transform: translateY(20px); } }
      `,
    },
    {
      rule: 'css-oversized-component-style',
      file: 'src/app/huge.component.scss',
      bad: '.a { color: red; }\n'.repeat(1500),
      good: '.a { color: red; }\n'.repeat(20),
    },
    {
      rule: 'img-missing-lazy-or-ngsrc',
      file: 'src/app/gallery.component.html',
      bad: `<img src="/photo.jpg" width="400" height="300" alt="photo" />`,
      good: `
        <img src="/hero.jpg" width="1200" height="600" fetchpriority="high" alt="hero" />
        <img src="/thumb.jpg" width="200" height="200" loading="lazy" alt="thumb" />
        <img ngSrc="/opt.jpg" width="300" height="200" alt="opt" />
      `,
    },
    {
      rule: 'cjs-or-heavy-barrel-import',
      file: 'src/app/utils.ts',
      bad: `import _ from 'lodash';\nimport moment from 'moment';`,
      expectedCount: 2,
      good: `import { debounce } from 'lodash-es';\nimport { format } from 'date-fns';`,
    },
    {
      rule: 'large-list-unvirtualized',
      file: 'src/app/audit-table.component.html',
      bad: `<table><tbody>@for (row of auditRows(); track row.id) { <tr><td>{{ row.id }}</td></tr> }</tbody></table>`,
      good: `<cdk-virtual-scroll-viewport itemSize="48">@for (row of auditRows(); track row.id) { <div>{{ row.id }}</div> }</cdk-virtual-scroll-viewport>`,
    },
  ];

  for (const tc of CASES) {
    it(`triggers and passes cleanly for rule ${tc.rule}`, () => {
      const badHits = ruleHits(tc.file, tc.bad, tc.rule);
      assert.equal(
        badHits.length,
        tc.expectedCount ?? 1,
        `Expected ${tc.expectedCount ?? 1} hit(s) for bad fixture of ${tc.rule}, got ${badHits.length}`
      );
      const goodHits = ruleHits(tc.file, tc.good, tc.rule);
      assert.equal(
        goodHits.length,
        0,
        `Expected 0 hits for good fixture of ${tc.rule}, got ${JSON.stringify(goodHits)}`
      );
    });
  }
});

describe('perf-scan.mjs Angular 20 signal guard, zoneless auto-skip & inline perf-allow', () => {
  it('never flags zero-arg Angular 20 signal reads foo() as angular-template-method-call', () => {
    const html = `
      <h1>{{ title() }}</h1>
      <p [title]="subtitle()" [class.active]="isActive()">{{ count() + total() }}</p>
      <button (click)="saveItem(item().id, true)">Save</button>
    `;
    const hits = ruleHits('src/app/signals.component.html', html, 'angular-template-method-call');
    assert.equal(hits.length, 0);
  });

  it('auto-skips angular-zone-polling-or-raf in zoneless Angular apps', () => {
    withTempDir((dir) => {
      writeFiles(dir, {
        'package.json': JSON.stringify({
          dependencies: { '@angular/core': '^20.3.0', '@angular/cdk': '^20.3.0' },
        }),
        'src/app/app.config.ts': `export const appConfig = { providers: [provideZonelessChangeDetection()] };`,
        'src/app/anim.component.ts': `
          @Component({ selector: 'app-anim', template: '', changeDetection: ChangeDetectionStrategy.OnPush })
          export class AnimComponent {
            tick() { requestAnimationFrame(() => this.tick()); }
          }
        `,
      });
      const stack = detectFrontendStack(dir);
      assert.equal(stack.isZoneless, true);
      assert.equal(stack.hasCdkScrolling, true);

      const report = scanProject({ root: dir });
      assert.ok(
        report.skippedRules.some(
          (r) => r.rule === 'angular-zone-polling-or-raf' && r.skippedReason === 'zoneless-app'
        )
      );
      assert.equal(
        report.findings.filter((f) => f.rule === 'angular-zone-polling-or-raf').length,
        0
      );
    });
  });

  it('honors inline perf-allow with >= 10-char reason and rejects short reasons', () => {
    const validSuppressed = `
      <!-- perf-allow:angular-for-track-index static skeleton placeholder rows never reorder -->
      @for (s of skeletons; track $index) { <div class="skel"></div> }
    `;
    assert.equal(
      ruleHits('src/app/skel.component.html', validSuppressed, 'angular-for-track-index').length,
      0
    );

    const tooShort = `
      <!-- perf-allow:angular-for-track-index short -->
      @for (s of skeletons; track $index) { <div class="skel"></div> }
    `;
    assert.equal(
      ruleHits('src/app/skel.component.html', tooShort, 'angular-for-track-index').length,
      1
    );
  });
});

describe('perf-scan.mjs shrink-only baseline, allowlist, --min-files canary, --git & symlink CLI', () => {
  it('enforces shrink-only --baseline / --write-baseline and refuses raising without --force-raise', () => {
    withTempDir((dir) => {
      const baselineFile = join(dir, 'perf-baseline.json');
      writeFiles(dir, {
        'package.json': JSON.stringify({ dependencies: { '@angular/core': '^20.0.0' } }),
        'src/app/a.component.ts': `@Component({ selector: 'app-a', template: '' })\nexport class AComponent {}`,
      });

      // Initial baseline write creates baseline and passes
      const initRep = scanProject({ root: dir, baseline: baselineFile, writeBaseline: true });
      assert.equal(initRep.exitCode, 0);
      assert.equal(initRep.baselineWritten, true);
      assert.equal(initRep.summary.baselined, 1);
      assert.equal(initRep.summary.active, 0);

      // Adding a new violation causes check mode to fail (exit 1)
      writeFiles(dir, {
        'src/app/b.component.ts': `@Component({ selector: 'app-b', template: '' })\nexport class BComponent {}`,
      });
      const checkRep = scanProject({ root: dir, baseline: baselineFile });
      assert.equal(checkRep.exitCode, 1);
      assert.equal(checkRep.summary.active, 1);

      // --write-baseline refuses to raise without --force-raise
      const refuseRep = scanProject({ root: dir, baseline: baselineFile, writeBaseline: true });
      assert.equal(refuseRep.exitCode, 1);
      assert.equal(refuseRep.baselineWritten, false);
      assert.ok(refuseRep.baselineRefused);

      // --write-baseline --force-raise succeeds
      const raiseRep = scanProject({
        root: dir,
        baseline: baselineFile,
        writeBaseline: true,
        forceRaise: true,
      });
      assert.equal(raiseRep.exitCode, 0);
      assert.equal(raiseRep.baselineWritten, true);

      // Fixing a violation shrinks baseline cleanly
      writeFiles(dir, {
        'src/app/b.component.ts': `@Component({ selector: 'app-b', template: '', changeDetection: ChangeDetectionStrategy.OnPush })\nexport class BComponent {}`,
      });
      const shrinkRep = scanProject({ root: dir, baseline: baselineFile, writeBaseline: true });
      assert.equal(shrinkRep.exitCode, 0);
      assert.equal(shrinkRep.baselineWritten, true);
      const written = JSON.parse(readFileSync(baselineFile, 'utf8'));
      assert.equal(Object.keys(written.entries).length, 1);
    });
  });

  it('validates allowlist min reason length (>= 15 chars) and detects stale allowlist entries', () => {
    withTempDir((dir) => {
      writeFiles(dir, {
        'package.json': JSON.stringify({ dependencies: { '@angular/core': '^20.0.0' } }),
        'src/app/a.component.ts': `@Component({ selector: 'app-a', template: '' })\nexport class AComponent {}`,
        'src/app/clean.component.ts': `@Component({ selector: 'app-c', template: '', changeDetection: ChangeDetectionStrategy.OnPush })\nexport class CComponent {}`,
      });

      // Invalid short reason -> exit 2
      const shortAllow = join(dir, 'allow-short.json');
      writeFileSync(
        shortAllow,
        JSON.stringify({
          schemaVersion: 1,
          entries: [{ file: 'src/app/a.component.ts', rule: 'angular-missing-onpush', reason: 'too short' }],
        })
      );
      const shortRep = scanProject({ root: dir, allowlist: shortAllow });
      assert.equal(shortRep.exitCode, 2);
      assert.equal(shortRep.summary.invalidAllowlistEntries, 1);

      // Valid allowlist entry passes (exit 0)
      const validAllow = join(dir, 'allow-valid.json');
      writeFileSync(
        validAllow,
        JSON.stringify({
          schemaVersion: 1,
          entries: [
            {
              file: 'src/app/a.component.ts',
              rule: 'angular-missing-onpush',
              reason: 'Third-party wrapper requires default detection during migration',
              addedBy: 'team',
            },
          ],
        })
      );
      const validRep = scanProject({ root: dir, allowlist: validAllow });
      assert.equal(validRep.exitCode, 0);
      assert.equal(validRep.summary.allowlisted, 1);

      // Stale allowlist entry fails (exit 1)
      const staleAllow = join(dir, 'allow-stale.json');
      writeFileSync(
        staleAllow,
        JSON.stringify({
          schemaVersion: 1,
          entries: [
            {
              file: 'src/app/clean.component.ts',
              rule: 'angular-missing-onpush',
              reason: 'Already fixed component should be flagged as stale allowlist entry',
              addedBy: 'team',
            },
          ],
        })
      );
      const staleRep = scanProject({ root: dir, allowlist: staleAllow, rules: ['angular-missing-onpush'], failOn: 'p0' });
      assert.equal(staleRep.exitCode, 1);
      assert.equal(staleRep.summary.staleAllowlistEntries, 1);
    });
  });

  it('exits 2 on --min-files liveness canary failure and bad CLI flags', () => {
    withTempDir((dir) => {
      writeFiles(dir, {
        'src/app/clean.component.ts': `@Component({ selector: 'app-c', template: '', changeDetection: ChangeDetectionStrategy.OnPush })\nexport class CComponent {}`,
      });
      const canaryRep = scanProject({ root: dir, minFiles: 5 });
      assert.equal(canaryRep.exitCode, 2);
      assert.match(canaryRep.error, /Liveness canary/);
    });

    const parsed = parseArgs(['--bogus-flag']);
    assert.ok(parsed.error);
  });

  it('supports --git mode, --json schemaVersion: 1, and symlinked CLI invocation', () => {
    withTempDir((dir) => {
      const repoDir = join(dir, 'repo');
      mkdirSync(repoDir, { recursive: true });
      execFileSync('git', ['init', '-q'], { cwd: repoDir });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });

      writeFiles(repoDir, {
        'package.json': JSON.stringify({ dependencies: { '@angular/core': '^20.0.0' } }),
        'src/app/existing.component.ts': `@Component({ selector: 'app-e', template: '' })\nexport class EComponent {}`,
      });
      execFileSync('git', ['add', '.'], { cwd: repoDir });
      execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repoDir });

      // Add a new clean untracked file: --git should only scan the new file and exit 0
      writeFiles(repoDir, {
        'src/app/new.component.ts': `@Component({ selector: 'app-n', template: '', changeDetection: ChangeDetectionStrategy.OnPush })\nexport class NComponent {}`,
      });

      const symlinkBin = join(dir, 'perf-scan-link.mjs');
      symlinkSync(SCRIPT_PATH, symlinkBin);

      const res = spawnSync(process.execPath, [symlinkBin, '--root', repoDir, '--git', '--json'], {
        encoding: 'utf8',
      });
      assert.equal(res.status, 0, res.stderr);
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.schemaVersion, 1);
      assert.equal(parsed.tool, 'perf-scan');
      assert.equal(parsed.filesScanned, 1);
      assert.equal(parsed.summary.active, 0);
    });
  });

  it('catches multi-line ES imports and re-exports while ignoring multi-line type-only imports/exports', () => {
    const multiLineSentry = `
      import {
        init,
        createErrorHandler,
      } from '@sentry/angular';
      import * as SentryNs
        from '@sentry/angular';
      import DefaultSentry, {
        captureException,
      } from '@sentry/angular';
      export {
        BrowserTracing,
      } from '@sentry/angular';
      export *
        from '@sentry/angular';
    `;
    const sentryHits = ruleHits(
      'src/app/features/dashboard/dashboard.component.ts',
      multiLineSentry,
      'lazy-boundary-violation'
    );
    assert.equal(sentryHits.length, 5);

    const multiLineLodash = `
      import {
        debounce,
        throttle,
      } from 'lodash';
      export {
        cloneDeep,
      } from 'lodash';
    `;
    const lodashHits = ruleHits('src/app/utils.ts', multiLineLodash, 'cjs-or-heavy-barrel-import');
    assert.equal(lodashHits.length, 2);

    const multiLineTypeOnly = `
      import type {
        Event,
        Scope,
      } from '@sentry/angular';
      import {
        type Breadcrumb,
        type User,
      } from '@sentry/angular';
      export type {
        Event,
      } from '@sentry/angular';
      export {
        type Scope,
      } from '@sentry/angular';
      const x = 'import { debounce } from "lodash"';
    `;
    assert.equal(
      ruleHits('src/app/features/dashboard/types.ts', multiLineTypeOnly, 'lazy-boundary-violation').length,
      0
    );
    assert.equal(
      ruleHits('src/app/utils.ts', multiLineTypeOnly, 'cjs-or-heavy-barrel-import').length,
      0
    );
  });

  it('scans component-scoped @Injectable() by default and root services only when scanRootServices is true', () => {
    const componentScopedService = `
      @Injectable()
      export class LocalFeatureService {
        init() {
          this.stream$.subscribe((v) => console.log(v));
        }
      }
    `;
    const rootService = `
      @Injectable({ providedIn: 'root' })
      export class GlobalRootService {
        init() {
          this.stream$.subscribe((v) => console.log(v));
        }
      }
    `;

    // Default scanRootServices: false -> component-scoped service IS flagged, root service is skipped
    assert.equal(ruleHits('src/app/local.service.ts', componentScopedService, 'rxjs-uncleaned-subscribe').length, 1);
    assert.equal(ruleHits('src/app/global.service.ts', rootService, 'rxjs-uncleaned-subscribe').length, 0);

    // scanRootServices: true -> both are flagged
    const rootEnabledCfg = { rules: { 'rxjs-uncleaned-subscribe': { scanRootServices: true } } };
    assert.equal(
      ruleHits('src/app/global.service.ts', rootService, 'rxjs-uncleaned-subscribe', { config: rootEnabledCfg }).length,
      1
    );
    assert.equal(
      ruleHits('src/app/local.service.ts', componentScopedService, 'rxjs-uncleaned-subscribe', { config: rootEnabledCfg }).length,
      1
    );
  });

  it('supports --git and --git-base from a monorepo subdirectory and includes uncommitted tracked edits', () => {
    withTempDir((dir) => {
      const repoDir = join(dir, 'monorepo');
      const appRoot = join(repoDir, 'apps', 'web');
      mkdirSync(appRoot, { recursive: true });
      execFileSync('git', ['init', '-q'], { cwd: repoDir });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });

      writeFiles(repoDir, {
        'apps/web/package.json': JSON.stringify({ dependencies: { '@angular/core': '^20.0.0' } }),
        'apps/web/src/a.component.ts': `@Component({ selector: 'app-a', template: '', changeDetection: ChangeDetectionStrategy.OnPush })\nexport class AComponent {}`,
        'apps/web/src/b.component.ts': `@Component({ selector: 'app-b', template: '', changeDetection: ChangeDetectionStrategy.OnPush })\nexport class BComponent {}`,
        'apps/other/src/c.component.ts': `@Component({ selector: 'app-c', template: '' })\nexport class CComponent {}`,
      });
      execFileSync('git', ['add', '.'], { cwd: repoDir });
      execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: repoDir });
      const baseRef = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();

      // Commit a bad change in apps/web/src/a.component.ts
      writeFiles(repoDir, {
        'apps/web/src/a.component.ts': `@Component({ selector: 'app-a', template: '' })\nexport class AComponent {}`,
      });
      execFileSync('git', ['add', '.'], { cwd: repoDir });
      execFileSync('git', ['commit', '-q', '-m', 'feat'], { cwd: repoDir });

      // Make an uncommitted tracked modification in apps/web/src/b.component.ts
      writeFiles(repoDir, {
        'apps/web/src/b.component.ts': `@Component({ selector: 'app-b', template: '' })\nexport class BComponent {}`,
      });

      // --git from subdirectory finds the uncommitted modified tracked file (relative to apps/web)
      const gitRep = scanProject({ root: appRoot, git: true });
      assert.equal(gitRep.filesScanned, 1);
      assert.equal(gitRep.summary.active, 1);
      assert.equal(gitRep.findings[0].file, 'src/b.component.ts');

      // --git-base from subdirectory finds BOTH the committed diff AND the uncommitted tracked edit
      const baseRep = scanProject({ root: appRoot, git: true, gitBase: baseRef });
      assert.equal(baseRep.filesScanned, 2);
      assert.equal(baseRep.summary.active, 2);
      assert.deepEqual(
        baseRep.findings.map((f) => f.file).sort(),
        ['src/a.component.ts', 'src/b.component.ts']
      );
    });
  });

  it('rejects --write-baseline on partial/filtered scans and ignores disabled rules in staleAllowlist/staleBaseline', () => {
    withTempDir((dir) => {
      const baselineFile = join(dir, 'perf-baseline.json');
      const allowlistFile = join(dir, 'perf-allowlist.json');
      writeFiles(dir, {
        'package.json': JSON.stringify({ dependencies: { '@angular/core': '^20.0.0' } }),
        'src/app/a.component.ts': `@Component({ selector: 'app-a', template: '' })\nexport class AComponent {}`,
        'src/app/b.component.ts': `import _ from 'lodash';\nexport const x = _;`,
      });

      const fullInit = scanProject({ root: dir, baseline: baselineFile, writeBaseline: true });
      assert.equal(fullInit.exitCode, 0);
      const originalBaselineText = readFileSync(baselineFile, 'utf8');

      // Partial/filtered --write-baseline must exit 2 and NOT overwrite the existing baseline
      for (const partialOpts of [
        { paths: ['src/app/a.component.ts'] },
        { rules: ['angular-missing-onpush'] },
        { excludeRules: ['cjs-or-heavy-barrel-import'] },
        { git: true },
      ]) {
        const res = scanProject({ root: dir, baseline: baselineFile, writeBaseline: true, ...partialOpts });
        assert.equal(res.exitCode, 2, `Expected exit 2 for ${JSON.stringify(partialOpts)}`);
        assert.equal(readFileSync(baselineFile, 'utf8'), originalBaselineText);
      }

      // Disabled rules in --rules subset must not be reported as stale in allowlist or baseline
      writeFileSync(
        allowlistFile,
        JSON.stringify({
          schemaVersion: 1,
          entries: [
            {
              file: 'src/app/b.component.ts',
              rule: 'cjs-or-heavy-barrel-import',
              reason: 'Legacy utility awaiting lodash-es migration in Q3',
              addedBy: 'team',
            },
          ],
        })
      );
      const filteredRep = scanProject({
        root: dir,
        baseline: baselineFile,
        allowlist: allowlistFile,
        rules: ['angular-missing-onpush'],
      });
      assert.equal(filteredRep.exitCode, 0);
      assert.equal(filteredRep.summary.staleAllowlistEntries, 0);
      assert.equal(filteredRep.summary.staleBaselineEntries, 0);
    });
  });

  it('handles JSX/TSX closing tags without regex corruption and parses TS generic/object type annotations', () => {
    // Closing tag `</span>` must not start regex-literal mode and corrupt `<img ... />` on the same line
    const tsx = `
      export function Card() {
        const isMatch = (s: string) => /foo\\/bar/.test(s);
        return <div><span>Hello</span><img src="/photo.jpg" alt="photo" /></div>;
      }
    `;
    assert.equal(ruleHits('src/Card.tsx', tsx, 'img-missing-dimensions').length, 1);
    assert.equal(ruleHits('src/Card.tsx', tsx, 'img-missing-lazy-or-ngsrc').length, 1);

    // Class generic with `{ id: string }` and getter return type `{ a: number }` must locate real bodies
    const tsComp = `
      @Component({
        selector: 'app-typed',
        template: '<div>{{ cfg.a }}</div>',
        changeDetection: ChangeDetectionStrategy.OnPush
      })
      export class TypedComponent extends BaseComponent<{ id: string }> implements OnInit {
        items = [1, 2];
        ngOnInit() {
          this.stream$.subscribe((v) => console.log(v));
        }
        get cfg(): { a: number } | { fallback: boolean } {
          return { a: this.items.map((x) => x * 2).length };
        }
      }
    `;
    assert.equal(ruleHits('src/app/typed.component.ts', tsComp, 'angular-impure-template-getter').length, 1);
    assert.equal(ruleHits('src/app/typed.component.ts', tsComp, 'rxjs-uncleaned-subscribe').length, 1);
  });

  it('handles rxjs-uncleaned-subscribe add/push teardowns without arrow/comparison false negatives', () => {
    const comp = `
      @Component({ selector: 'app-subs', template: '', changeDetection: ChangeDetectionStrategy.OnPush })
      export class SubsComponent implements OnInit, OnDestroy {
        private subs = new Subscription();
        private sub?: Subscription;
        ngOnInit() {
          // Valid teardowns: should NOT be flagged
          this.subs.add(this.obs1$.subscribe());
          this.subs.push(this.obs2$.pipe(map((x) => x + 1)).subscribe());
          this.sub = this.obs3$.pipe(map((x) => x + 1)).subscribe();
          // Genuine uncleaned subscriptions: MUST be flagged despite .unsubscribe() in class
          this.a$.pipe(map((x) => x + 1)).subscribe();
          this.b$.pipe(filter((x) => x <= 5 && x >= 1 && x != 2 && x == 3)).subscribe();
          if (this.flag == true) this.c$.subscribe();
        }
        ngOnDestroy() {
          this.subs.unsubscribe();
          this.sub?.unsubscribe();
        }
      }
    `;
    const hits = ruleHits('src/app/subs.component.ts', comp, 'rxjs-uncleaned-subscribe');
    assert.equal(hits.length, 3);
  });

  it('ignores imports, exports, require(), and @HostListener inside string and template literals', () => {
    const code = `
      @Component({ selector: 'app-docs', template: '', changeDetection: ChangeDetectionStrategy.OnPush })
      export class DocsComponent {
        readonly example1 = "const _ = require('lodash');";
        readonly example2 = \`
          import * as Sentry from '@sentry/angular';
          export { init } from '@sentry/angular';
          @HostListener('window:scroll')
        \`;
      }
    `;
    assert.equal(ruleHits('src/app/docs.component.ts', code, 'lazy-boundary-violation').length, 0);
    assert.equal(ruleHits('src/app/docs.component.ts', code, 'cjs-or-heavy-barrel-import').length, 0);
    assert.equal(ruleHits('src/app/docs.component.ts', code, 'angular-high-freq-hostlistener').length, 0);
  });

  it('excludes excludeDirs in --git mode and does not write baseline when allowlist has invalid entries', () => {
    withTempDir((dir) => {
      const repoDir = join(dir, 'repo');
      mkdirSync(repoDir, { recursive: true });
      execFileSync('git', ['init', '-q'], { cwd: repoDir });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });

      writeFiles(repoDir, {
        'package.json': JSON.stringify({ dependencies: { '@angular/core': '^20.0.0' } }),
        'src/app/clean.component.ts': `@Component({ selector: 'app-c', template: '', changeDetection: ChangeDetectionStrategy.OnPush })\nexport class CComponent {}`,
      });
      execFileSync('git', ['add', '.'], { cwd: repoDir });
      execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repoDir });

      // Untracked files under default excluded dir (dist/) and custom excluded dir (generated/)
      writeFiles(repoDir, {
        'dist/app/bad.component.ts': `@Component({ selector: 'app-d', template: '' })\nexport class DComponent {}`,
        'generated/bad.component.ts': `@Component({ selector: 'app-g', template: '' })\nexport class GComponent {}`,
      });
      const cfgPath = join(repoDir, 'perf-scan.config.json');
      writeFileSync(cfgPath, JSON.stringify({ excludeDirs: ['dist', 'generated'] }));

      const gitRep = scanProject({ root: repoDir, git: true, config: cfgPath });
      assert.equal(gitRep.exitCode, 0);
      assert.equal(gitRep.filesScanned, 0);
      assert.equal(gitRep.summary.active, 0);

      // Invalid allowlist entry + --write-baseline must exit 2 and NOT create/overwrite baseline file
      writeFiles(repoDir, {
        'src/app/bad.component.ts': `@Component({ selector: 'app-b', template: '' })\nexport class BComponent {}`,
      });
      const invalidAllowPath = join(repoDir, 'allow-invalid.json');
      writeFileSync(
        invalidAllowPath,
        JSON.stringify({
          schemaVersion: 1,
          entries: [{ file: 'src/app/bad.component.ts', rule: 'angular-missing-onpush', reason: 'too short' }],
        })
      );
      const baselinePath = join(repoDir, 'perf-baseline.json');
      const writeRep = scanProject({
        root: repoDir,
        allowlist: invalidAllowPath,
        baseline: baselinePath,
        writeBaseline: true,
      });
      assert.equal(writeRep.exitCode, 2);
      assert.equal(writeRep.baselineWritten, false);
      assert.equal(existsSync(baselinePath), false);
    });
  });
});
