import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  checkDecoration,
  checkEmojiInChrome,
  checkGenericDashboard,
  checkInertControls,
  checkMissingStates,
  checkOutlineRemoval,
  checkPasteBlocking,
  checkReducedMotionKill,
  checkScaleZero,
  checkSlopCopy,
  checkTransitionAll,
  checkViewportZoomLock,
  collectAccentHues,
  collectLabels,
  collectRadii,
  duplicateLabelFindings,
  exitCodeFor,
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
