import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  buildWiringSnapshot,
  checkBareGridFr,
  checkBorderWidthShift,
  checkDarkSurfaceMissingColor,
  checkDecoration,
  checkEmojiInChrome,
  checkGenericDashboard,
  checkHorizontalOverflowTraps,
  checkInertControls,
  checkMissingReducedMotion,
  checkMissingStates,
  checkOutlineRemoval,
  checkPasteBlocking,
  checkReducedMotionKill,
  checkScaleZero,
  checkSlopCopy,
  checkStickyTopCollisions,
  checkTransitionAll,
  checkViewportZoomLock,
  collectAccentHues,
  collectLabels,
  collectRadii,
  compareWiring,
  duplicateLabelFindings,
  exitCodeFor,
  extractWiring,
  scanFiles,
} from '../skills/ui-review/scripts/ui-slop-check.mjs';

test('flags inert controls and passes real controls', () => {
  const bad = `
    <a href="#">Docs</a>
    <button onClick={() => {}}>Save</button>
    <button>Export (coming soon)</button>
  `;
  const findings = checkInertControls('Page.tsx', bad);
  assert.equal(findings.length, 3);
  assert.ok(findings.every((f) => f.rule === 'inert-control' && f.severity === 'error'));

  const good = `
    <a href="/docs">Docs</a>
    <button onClick={handleSave}>Save</button>
  `;
  assert.equal(checkInertControls('Page.tsx', good).length, 0);
});

test('flags viewport zoom lock and passes accessible viewport', () => {
  const bad = `<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />`;
  assert.equal(checkViewportZoomLock('index.html', bad).length, 1);

  const good = `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />`;
  assert.equal(checkViewportZoomLock('index.html', good).length, 0);
});

test('flags transition: all and Tailwind transition-all', () => {
  assert.equal(checkTransitionAll('card.css', '.card { transition: all 200ms ease; }').length, 1);
  assert.equal(checkTransitionAll('Card.tsx', '<div className="transition-all duration-200" />').length, 1);
  assert.equal(checkTransitionAll('Card.tsx', '<div className="transition-transform duration-150" />').length, 0);
});

test('flags global 0.01ms reduced-motion kill and onPaste preventDefault', () => {
  const killCss = '@media (prefers-reduced-motion: reduce) { * { transition-duration: 0.01ms !important; } }';
  assert.equal(checkReducedMotionKill('app.css', killCss).length, 1);
  assert.equal(checkReducedMotionKill('app.css', '@media (prefers-reduced-motion: reduce) { .fade { transition: opacity 150ms; } }').length, 0);

  assert.equal(checkPasteBlocking('Form.tsx', '<input onPaste={(e) => e.preventDefault()} />').length, 1);
  assert.equal(checkPasteBlocking('Form.tsx', '<input onChange={onChange} />').length, 0);
});

test('flags outline-none without focus-visible replacement', () => {
  assert.equal(checkOutlineRemoval('Btn.tsx', '<button className="px-3 outline-none">Go</button>').length, 1);
  assert.equal(
    checkOutlineRemoval('Btn.tsx', '<button className="px-3 outline-none focus-visible:ring-2">Go</button>').length,
    0
  );
});

test('flags scale(0) surface entrances and allows subtle scale', () => {
  assert.equal(checkScaleZero('Menu.tsx', '<motion.div initial={{ opacity: 0, scale: 0 }} />').length, 1);
  assert.equal(checkScaleZero('menu.css', '.menu { transform: scale(0); }').length, 1);
  assert.equal(checkScaleZero('Menu.tsx', '<motion.div initial={{ opacity: 0, scale: 0.96 }} />').length, 0);
});

test('flags missing async UI states when fetching data', () => {
  const bad = `
    export function List() {
      const { data } = useQuery({ queryKey: ['items'], queryFn: fetchItems });
      return <ul>{data?.map((x) => <li key={x.id}>{x.name}</li>)}</ul>;
    }
  `;
  const findings = checkMissingStates('List.tsx', bad);
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /loading, empty, error/);

  const good = `
    export function List() {
      const { data, isLoading, isError } = useQuery({ queryKey: ['items'], queryFn: fetchItems });
      if (isLoading) return <Skeleton />;
      if (isError) return <ErrorBanner />;
      if (!data?.length) return <EmptyState />;
      return <ul>{data.map((x) => <li key={x.id}>{x.name}</li>)}</ul>;
    }
  `;
  assert.equal(checkMissingStates('List.tsx', good).length, 0);
});

test('flags emoji in chrome, AI decorations, generic dashboard and slop copy', () => {
  assert.equal(checkEmojiInChrome('Nav.tsx', '<button>🚀 Launch</button>').length, 1);
  assert.equal(checkEmojiInChrome('Nav.tsx', '<button><RocketIcon /> Launch</button>').length, 0);

  const deco = `
    <div className="bg-gradient-to-r from-indigo-500 to-purple-600 rounded-xl border-l-4">
      <Sparkles />
      <span className="bg-clip-text text-transparent">Hi</span>
      <span className="animate-ping" />
    </div>
  `;
  const decoRules = new Set(checkDecoration('Hero.tsx', deco).map((f) => f.rule));
  assert.ok(decoRules.has('default-gradient'));
  assert.ok(decoRules.has('gradient-text'));
  assert.ok(decoRules.has('sparkle-decoration'));
  assert.ok(decoRules.has('pulsing-dot'));
  assert.ok(decoRules.has('side-stripe-card'));

  const dash = `
    <main className="dashboard grid grid-cols-4">
      <div className="stat-card">Total Revenue</div>
      <div className="stat-card">Active Users</div>
    </main>
  `;
  assert.equal(checkGenericDashboard('Dash.tsx', dash).length, 1);

  const copy = `
    <p>Elevate your workflow with Acme Corp and Priya Nair.</p>
  `;
  assert.equal(checkSlopCopy('Copy.tsx', copy).length, 3);
});

test('detects cross-file duplicate CTA labels for the same intent', () => {
  const labels = [
    ...collectLabels('Header.tsx', '<a href="/login">Log in</a>'),
    ...collectLabels('Hero.tsx', '<button>Sign in</button>'),
  ];
  const dupes = duplicateLabelFindings(labels);
  assert.equal(dupes.length, 1);
  assert.equal(dupes[0].rule, 'duplicate-label');
});

test('strips inline SVG artwork when counting accent hues and collects radii', () => {
  const markup = `
    <div className="rounded-lg bg-emerald-500">
      <svg><path fill="#ff0000" /><circle stroke="#0000ff" /></svg>
    </div>
  `;
  assert.deepEqual(collectAccentHues(markup), ['emerald']);
  assert.deepEqual(collectRadii(markup), [8]);
});

test('scanFiles checks radius scale end-to-end and skips test files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ui-slop-check-'));
  try {
    const compFile = join(dir, 'Card.tsx');
    const testFile = join(dir, 'Card.test.tsx');
    writeFileSync(compFile, '<div className="rounded-lg rounded-2xl"><a href="#">Dead</a></div>', 'utf8');
    writeFileSync(testFile, '<a href="#">Test fixture</a>', 'utf8');

    const { findings, counts } = scanFiles([compFile, testFile], { radiusScale: [4, 8, 12] });
    assert.equal(counts.scannedFiles, 1);
    assert.equal(counts.errors, 1);
    assert.ok(findings.some((f) => f.rule === 'radius-off-scale' && f.message.includes('16px')));
    assert.equal(exitCodeFor(counts, 'error'), 1);
    assert.equal(exitCodeFor(counts, 'never'), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('flags border-width shift on hover/focus and passes constant width', () => {
  const badCss = `
    .field { border: 1px solid #cbd5e1; }
    .field:focus { border-width: 2px; border-color: #2563eb; }
  `;
  assert.equal(checkBorderWidthShift('field.css', badCss).length, 1);

  const badScss = `
    .btn {
      border: 1px solid #ccc;
      &:hover { border: 2px solid #000; }
    }
  `;
  assert.equal(checkBorderWidthShift('btn.scss', badScss).length, 1);

  const badTw = '<input className="border focus:border-2 px-3" />';
  assert.equal(checkBorderWidthShift('Input.tsx', badTw).length, 1);

  const goodCss = `
    .field { border: 1px solid #cbd5e1; }
    .field:focus { border-color: #2563eb; outline: 2px solid #2563eb; }
  `;
  assert.equal(checkBorderWidthShift('field.css', goodCss).length, 0);
  assert.equal(checkBorderWidthShift('Input.tsx', '<input className="border focus:border-blue-600 focus:outline-2" />').length, 0);
});

test('flags dark surface missing explicit color and passes when color is set', () => {
  const badCss = `
    :root { --surface-dark: #1f2226; }
    .panel { background-color: var(--surface-dark); padding: 16px; }
  `;
  assert.equal(checkDarkSurfaceMissingColor('panel.css', badCss).length, 1);

  const goodCss = `
    .panel { background-color: #1f2226; color: #fafafa; padding: 16px; }
    .scrim { background-color: rgba(0, 0, 0, 0.4); }
  `;
  assert.equal(checkDarkSurfaceMissingColor('panel.css', goodCss).length, 0);
});

test('flags multiple sticky top:0 collisions and passes single or offset sticky', () => {
  const badCss = `
    .app-header { position: sticky; top: 0; }
    .filter-bar { position: sticky; top: 0px; }
  `;
  assert.equal(checkStickyTopCollisions('layout.css', badCss).length, 1);

  const goodCss = `
    .app-header { position: sticky; top: 0; }
    .filter-bar { position: sticky; top: 56px; }
  `;
  assert.equal(checkStickyTopCollisions('layout.css', goodCss).length, 0);
});

test('flags bare 1fr grid tracks and passes minmax(0, 1fr)', () => {
  const badCss = '.grid { display: grid; grid-template-columns: repeat(3, 1fr); }';
  assert.equal(checkBareGridFr('grid.css', badCss).length, 1);
  assert.equal(checkBareGridFr('Grid.tsx', '<div className="grid grid-cols-[240px_1fr]" />').length, 1);

  const goodCss = '.grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }';
  assert.equal(checkBareGridFr('grid.css', goodCss).length, 0);
  assert.equal(checkBareGridFr('Grid.tsx', '<div className="grid grid-cols-[240px_minmax(0,1fr)]" />').length, 0);
});

test('flags 100vw and overflow-x: hidden traps and passes 100% / overflow-x: clip', () => {
  const badCss = `
    body { overflow-x: hidden; }
    .hero { width: 100vw; }
  `;
  assert.equal(checkHorizontalOverflowTraps('page.css', badCss).length, 2);
  assert.equal(checkHorizontalOverflowTraps('Page.tsx', '<main className="w-screen overflow-x-hidden" />').length, 2);

  const goodCss = `
    body { overflow-x: clip; }
    .hero { width: 100%; }
    .avatar { overflow: hidden; border-radius: 9999px; }
  `;
  assert.equal(checkHorizontalOverflowTraps('page.css', goodCss).length, 0);
  assert.equal(checkHorizontalOverflowTraps('Page.tsx', '<main className="w-full overflow-x-clip" />').length, 0);
});

test('flags animations/transform transitions missing prefers-reduced-motion', () => {
  const badCss = `
    @keyframes slideIn { from { transform: translateY(8px); } to { transform: none; } }
    .drawer { animation: slideIn 200ms ease-out; }
  `;
  assert.equal(checkMissingReducedMotion('drawer.css', badCss).length, 1);

  const goodCss = `
    @keyframes slideIn { from { transform: translateY(8px); } to { transform: none; } }
    .drawer { animation: slideIn 200ms ease-out; }
    @media (prefers-reduced-motion: reduce) {
      .drawer { animation: none; }
    }
  `;
  assert.equal(checkMissingReducedMotion('drawer.css', goodCss).length, 0);
  assert.equal(checkMissingReducedMotion('Pulse.tsx', '<div className="animate-spin" />').length, 1);
  assert.equal(checkMissingReducedMotion('Pulse.tsx', '<div className="animate-spin motion-reduce:animate-none" />').length, 0);
});

test('extractWiring and compareWiring detect dropped interactive hooks across Angular/React markup', () => {
  const before = `
    <a routerLink="/billing">Billing</a>
    <a href="/docs">Docs</a>
    <form (ngSubmit)="save()">
      <input name="email" formControlName="email" data-testid="email-input" />
      <button type="submit" (click)="track()">Save</button>
    </form>
  `;
  const after = `
    <a routerLink="/billing">Billing</a>
    <form>
      <input name="email" />
    </form>
  `;
  const dir = mkdtempSync(join(tmpdir(), 'ui-wiring-'));
  try {
    const file = join(dir, 'page.html');
    writeFileSync(file, before, 'utf8');
    const beforeSnap = buildWiringSnapshot([file]);
    assert.deepEqual(extractWiring(file, before).links, ['/billing', '/docs']);
    assert.ok(beforeSnap.wiring.fields.includes('email'));
    assert.ok(beforeSnap.wiring.testHooks.includes('email-input'));
    assert.ok(beforeSnap.wiring.handlers.some((h) => h.startsWith('(click)=')));
    assert.ok(beforeSnap.wiring.buttons.length === 1);

    writeFileSync(file, after, 'utf8');
    const afterSnap = buildWiringSnapshot([file]);
    const cmp = compareWiring(beforeSnap, afterSnap);
    assert.ok(cmp.findings.some((f) => f.rule === 'dropped-wiring' && f.severity === 'error' && f.message.includes('links')));
    assert.ok(cmp.findings.some((f) => f.rule === 'dropped-wiring' && f.severity === 'error' && f.message.includes('handlers')));
    assert.ok(cmp.findings.some((f) => f.rule === 'dropped-wiring' && f.severity === 'error' && f.message.includes('testHooks')));
    assert.ok(cmp.findings.some((f) => f.rule === 'dropped-wiring' && f.severity === 'error' && f.message.includes('buttons')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
