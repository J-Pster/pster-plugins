import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buildWiringSnapshot,
  checkBareGridFr,
  checkBorderPlusWideShadow,
  checkBorderWidthShift,
  checkColorSchemeMissing,
  checkDarkDevTool,
  checkDarkSurfaceMissingColor,
  checkDecoration,
  checkEmojiInChrome,
  checkGenericDashboard,
  checkHorizontalOverflowTraps,
  checkInertControls,
  checkLaunchPage,
  checkMissingReducedMotion,
  checkMissingStates,
  checkMixedNeutralFamilies,
  checkMobileInputZoom,
  checkNewFontImport,
  checkOutlineRemoval,
  checkOvercorrectionStudio,
  checkPaperEdition,
  checkPasteBlocking,
  checkPositiveTabindex,
  checkReducedMotionKill,
  checkReflexFontImport,
  checkScaleZero,
  checkSlopCopy,
  checkStickyTopCollisions,
  checkTransitionAll,
  checkUnlabeledIconButton,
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

const CLI_SCRIPT = resolve(fileURLToPath(import.meta.url), '..', '..', 'skills', 'ui-review', 'scripts', 'ui-slop-check.mjs');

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

test('flags Tailwind scale-0 surfaces and tiny animate-pulse dots without false positives on icons/skeletons', () => {
  assert.equal(checkScaleZero('Modal.tsx', '<div className="scale-0 rounded-xl p-6" />').length, 1);
  assert.equal(checkScaleZero('Icon.tsx', '<svg className="w-4 h-4 scale-0 transition-transform" />').length, 0);
  assert.equal(checkScaleZero('Icon.tsx', '<svg className="size-3.5 scale-0" />').length, 0);

  const badDot = '<span className="w-2 h-2 rounded-full animate-pulse bg-emerald-500" />';
  const dotFindings = checkDecoration('Status.tsx', badDot);
  assert.ok(dotFindings.some((f) => f.rule === 'pulsing-dot'));

  const skeleton = '<div className="h-4 w-32 animate-pulse rounded bg-slate-200" />';
  assert.equal(checkDecoration('Skeleton.tsx', skeleton).length, 0);

  const avatarSkeleton = '<div className="w-10 h-10 rounded-full animate-pulse bg-slate-200" />';
  assert.equal(checkDecoration('Avatar.tsx', avatarSkeleton).length, 0);
});

test('checkPaperEdition flags 3+ cues and passes clean cream serif article with 2 cues', () => {
  const bad = `
    <section className="bg-stone-50">
      <p className="font-mono uppercase text-xs tracking-widest">01 / MANIFESTO</p>
      <h1 className="font-serif">Crafted for <em>slow</em> reading</h1>
    </section>
  `;
  const hits = checkPaperEdition('Editorial.tsx', bad);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule, 'paper-edition-cues');
  assert.equal(hits[0].severity, 'warning');

  const clean = `
    <article className="bg-stone-50 font-serif">
      <h1>Quarterly Engineering Notes</h1>
      <p>Longform technical documentation without template eyebrows or italic hero gimmicks.</p>
    </article>
  `;
  assert.equal(checkPaperEdition('Article.tsx', clean).length, 0);
});

test('checkLaunchPage flags 3+ cues and passes clean dark 3-col page with 2 cues', () => {
  const bad = `
    <main className="bg-black text-white">
      <div className="bg-purple-600/30 blur-3xl rounded-full" />
      <span className="rounded-full px-3">Introducing v2.4</span>
      <img className="-rotate-2 shadow-2xl rounded-xl" src="/preview.png" />
      <div className="grid md:grid-cols-3 gap-6"><div className="rounded-2xl" /></div>
    </main>
  `;
  const hits = checkLaunchPage('Landing.tsx', bad);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule, 'launch-page-cues');

  const clean = `
    <main className="bg-zinc-950 text-zinc-100">
      <div className="grid md:grid-cols-3 gap-6">
        <div className="rounded-xl p-4">Feature A</div>
      </div>
    </main>
  `;
  assert.equal(checkLaunchPage('Pricing.tsx', clean).length, 0);
});

test('checkDarkDevTool flags 3+ cues and passes clean dark CLI docs with 2 cues', () => {
  const bad = `
    <section className="bg-zinc-950 bg-[linear-gradient(to_right,#222_1px,transparent_1px)] border border-white/10">
      <div className="flex gap-1"><span className="bg-red-500" /><span className="bg-yellow-500" /><span className="bg-green-500" /></div>
      <pre>$ npx create-stack@latest</pre>
      <span className="animate-ping rounded-full bg-emerald-400" />
    </section>
  `;
  const hits = checkDarkDevTool('Hero.tsx', bad);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule, 'dark-dev-tool-cues');

  const clean = `
    <section className="bg-zinc-950 text-zinc-100">
      <pre>$ pnpm install my-cli</pre>
    </section>
  `;
  assert.equal(checkDarkDevTool('CliDocs.tsx', clean).length, 0);
});

test('checkOvercorrectionStudio flags 3+ cues and passes clean off-white editorial page', () => {
  const bad = `
    <div className="bg-stone-50">
      <header><span>LISBON / TOKYO</span><span>{now.toLocaleTimeString()}</span></header>
      <span className="font-mono">(01) SELECTED WORK</span>
      <h1 className="text-7xl tracking-tighter">Digital Objects</h1>
    </div>
  `;
  const hits = checkOvercorrectionStudio('Studio.tsx', bad);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule, 'overcorrection-studio-cues');

  const clean = `
    <div className="bg-stone-50">
      <h1 className="text-7xl tracking-tighter">Annual Report</h1>
      <p>Plain editorial content without numbered mono labels or live city clocks.</p>
    </div>
  `;
  assert.equal(checkOvercorrectionStudio('Report.tsx', clean).length, 0);
});

test('checkReflexFontImport fires only under --posture studio in scanFiles', () => {
  const fontSnippet = `
    import { Space_Grotesk, Fraunces } from 'next/font/google';
    export const link = "https://fonts.googleapis.com/css2?family=Outfit:wght@400;600&display=swap";
  `;
  const direct = checkReflexFontImport('layout.tsx', fontSnippet);
  assert.equal(direct.length, 2);
  assert.ok(direct.every((f) => f.rule === 'reflex-font-import'));
  assert.equal(checkReflexFontImport('layout.tsx', "import { Inter, IBM_Plex_Mono } from 'next/font/google';").length, 0);

  const dir = mkdtempSync(join(tmpdir(), 'ui-posture-font-'));
  try {
    const file = join(dir, 'layout.tsx');
    writeFileSync(file, fontSnippet, 'utf8');

    assert.equal(
      scanFiles([file]).findings.filter((f) => f.rule === 'reflex-font-import').length,
      0
    );
    assert.equal(
      scanFiles([file], { posture: 'creative' }).findings.filter((f) => f.rule === 'reflex-font-import').length,
      0
    );
    assert.equal(
      scanFiles([file], { posture: 'strict' }).findings.filter((f) => f.rule === 'reflex-font-import').length,
      0
    );
    assert.equal(
      scanFiles([file], { posture: 'studio' }).findings.filter((f) => f.rule === 'reflex-font-import').length,
      2
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scanFiles with posture strict suppresses template-originality rules while keeping craft/a11y checks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ui-posture-strict-'));
  try {
    const file = join(dir, 'TemplatePage.tsx');
    writeFileSync(
      file,
      `
      <div className="bg-stone-50">
        <header>LISBON / TOKYO</header>
        <p className="font-mono uppercase text-xs">01 / STUDIO</p>
        <h1 className="font-serif text-7xl tracking-tighter">Build <em>calm</em> tools</h1>
        <div className="bg-black bg-purple-600/20 blur-3xl -rotate-2 shadow-2xl grid md:grid-cols-3">
          <div className="rounded-2xl border-white/10 bg-[linear-gradient(to_right,#222_1px,transparent_1px)]">
            <pre>$ npx run-me</pre>
            <span className="animate-ping rounded-full bg-emerald-400" />
          </div>
        </div>
        <a href="#">Dead link</a>
        <button><svg><path d="M0 0" /></svg></button>
      </div>
      `,
      'utf8'
    );

    const templateRules = new Set([
      'paper-edition-cues',
      'launch-page-cues',
      'dark-dev-tool-cues',
      'overcorrection-studio-cues',
    ]);

    const creative = scanFiles([file], { posture: 'creative' });
    const creativeTemplateHits = creative.findings.filter((f) => templateRules.has(f.rule));
    assert.equal(creativeTemplateHits.length, 4);

    const strict = scanFiles([file], { posture: 'strict' });
    assert.equal(strict.findings.filter((f) => templateRules.has(f.rule)).length, 0);
    assert.ok(strict.findings.some((f) => f.rule === 'inert-control' && f.severity === 'error'));
    assert.ok(strict.findings.some((f) => f.rule === 'unlabeled-icon-button' && f.severity === 'warning'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('flags mixed warm/cool neutral families and passes single neutral ramp', () => {
  const bad = '<div className="bg-stone-50 text-slate-900 border-zinc-200" />';
  const hits = checkMixedNeutralFamilies('Card.tsx', bad);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule, 'mixed-neutral-families');

  const good = '<div className="bg-stone-50 text-stone-900 border-stone-200" />';
  assert.equal(checkMixedNeutralFamilies('Card.tsx', good).length, 0);
});

test('flags solid border combined with wide shadow and passes hairline rings or subtle shadows', () => {
  assert.equal(
    checkBorderPlusWideShadow('Card.tsx', '<div className="border border-slate-200 shadow-xl rounded-lg" />').length,
    1
  );
  assert.equal(
    checkBorderPlusWideShadow('Card.tsx', '<div className="border-0 shadow-xl rounded-lg" />').length,
    0
  );
  assert.equal(
    checkBorderPlusWideShadow('Card.tsx', '<div className="border border-transparent shadow-lg" />').length,
    0
  );
  assert.equal(
    checkBorderPlusWideShadow('Card.tsx', '<div className="border border-slate-200 shadow-sm" />').length,
    0
  );

  const badCss = '.card { border: 1px solid #e5e7eb; box-shadow: 0 10px 24px rgba(0, 0, 0, 0.12); }';
  assert.equal(checkBorderPlusWideShadow('card.css', badCss).length, 1);

  const goodCssRing = '.card { border: 1px solid #e5e7eb; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.04); }';
  assert.equal(checkBorderPlusWideShadow('card.css', goodCssRing).length, 0);
});

test('flags positive tabindex and passes 0 or -1', () => {
  assert.equal(checkPositiveTabindex('Form.html', '<input tabindex="2" />').length, 1);
  assert.equal(checkPositiveTabindex('Form.tsx', '<button tabIndex={3}>Next</button>').length, 1);
  assert.equal(checkPositiveTabindex('Form.tsx', '<button tabIndex={0}>Next</button><div tabIndex={-1} />').length, 0);
});

test('flags sub-16px mobile inputs and passes >=16px inputs and checkboxes', () => {
  assert.equal(checkMobileInputZoom('Form.tsx', '<input type="email" className="text-sm px-3" />').length, 1);
  assert.equal(checkMobileInputZoom('Form.tsx', '<select className="text-[14px] rounded" />').length, 1);
  assert.equal(checkMobileInputZoom('form.css', 'input { font-size: 14px; }').length, 1);

  assert.equal(checkMobileInputZoom('Form.tsx', '<input type="email" className="text-base sm:text-sm px-3" />').length, 0);
  assert.equal(checkMobileInputZoom('Form.tsx', '<input type="text" className="text-[16px] px-3" />').length, 0);
  assert.equal(checkMobileInputZoom('Form.tsx', '<input type="checkbox" className="text-xs" />').length, 0);
  assert.equal(checkMobileInputZoom('form.css', 'input { font-size: 16px; }').length, 0);
});

test('flags unlabeled icon-only buttons and passes accessible icon buttons', () => {
  assert.equal(
    checkUnlabeledIconButton('Nav.tsx', '<button onClick={close}><svg viewBox="0 0 24 24"><path d="M0 0" /></svg></button>').length,
    1
  );
  assert.equal(
    checkUnlabeledIconButton('Nav.tsx', '<button onClick={close}><CloseIcon className="w-4 h-4" /></button>').length,
    1
  );

  assert.equal(
    checkUnlabeledIconButton('Nav.tsx', '<button aria-label="Close"><CloseIcon /></button>').length,
    0
  );
  assert.equal(
    checkUnlabeledIconButton('Nav.tsx', '<button title="Close"><svg><path /></svg></button>').length,
    0
  );
  assert.equal(
    checkUnlabeledIconButton('Nav.tsx', '<button><CloseIcon /><span className="sr-only">Close</span></button>').length,
    0
  );
  assert.equal(
    checkUnlabeledIconButton('Nav.tsx', '<button><CloseIcon /> Close</button>').length,
    0
  );
});

test('checkSlopCopy flags Fieldnote/Lumen cast and second-gen slop copy clusters without flagging single words', () => {
  const cast = checkSlopCopy('Brand.tsx', '<p>Built by Fieldnote Labs and Lumen HQ.</p>');
  assert.equal(cast.filter((f) => f.rule === 'ai-placeholder-cast').length, 2);

  const virtueBad = checkSlopCopy('Hero.tsx', '<p>A calm, thoughtful tool for honest teams.</p>');
  assert.equal(virtueBad.filter((f) => f.rule === 'second-gen-slop-copy').length, 1);

  const contrastBad = checkSlopCopy('Hero.tsx', '<p>Fast, not bloated. Built for speed rather than theater.</p>');
  assert.equal(contrastBad.filter((f) => f.rule === 'second-gen-slop-copy').length, 1);

  const cleanSingle = checkSlopCopy('Hero.tsx', '<p>A calm workspace. Fast, not bloated.</p>');
  assert.equal(cleanSingle.filter((f) => f.rule === 'second-gen-slop-copy').length, 0);
});

test('checkColorSchemeMissing warns on dark-theme CSS without color-scheme and passes when declared or light-only', () => {
  const darkMissing = [
    { file: 'theme.css', content: '[data-theme="dark"] { background-color: #0f1115; color: #fafafa; }' },
  ];
  const hits = checkColorSchemeMissing(darkMissing);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule, 'color-scheme-missing');

  const darkOk = [
    { file: 'theme.css', content: '[data-theme="dark"] { color-scheme: dark; background-color: #0f1115; color: #fafafa; }' },
  ];
  assert.equal(checkColorSchemeMissing(darkOk).length, 0);

  const lightOnly = [
    { file: 'theme.css', content: ':root { background-color: #ffffff; color: #111827; }' },
  ];
  assert.equal(checkColorSchemeMissing(lightOnly).length, 0);
});

test('CLI exits with code 2 and clean stderr without stack trace on invalid --fail-on or --posture', () => {
  const badFailOn = spawnSync(process.execPath, [CLI_SCRIPT, '--fail-on', 'bogus'], { encoding: 'utf8' });
  assert.equal(badFailOn.status, 2);
  assert.match(badFailOn.stderr, /^ui-slop-check: --fail-on must be/);
  assert.ok(!badFailOn.stderr.includes('at parseArgs'));

  const badPosture = spawnSync(process.execPath, [CLI_SCRIPT, '--posture', 'bogus'], { encoding: 'utf8' });
  assert.equal(badPosture.status, 2);
  assert.match(badPosture.stderr, /^ui-slop-check: --posture must be/);
  assert.ok(!badPosture.stderr.includes('at parseArgs'));
});

test('fractional Tailwind widths (w-1/2, w-2/3) are not misclassified as tiny icons or pulsing dots', () => {
  assert.equal(checkScaleZero('Card.tsx', '<div className="w-1/2 scale-0 rounded-xl" />').length, 1);
  assert.equal(checkScaleZero('Icon.tsx', '<svg className="w-4 h-4 scale-0" />').length, 0);

  assert.equal(checkDecoration('Skeleton.tsx', '<div className="w-1/2 h-8 rounded-full animate-pulse" />').length, 0);
  assert.equal(checkDecoration('Dot.tsx', '<span className="w-2 h-2 rounded-full animate-pulse bg-green-500" />').length, 1);
});

test('warm/stone hex classifiers ignore bright reds/oranges/yellows/cool-white and stop at closing tags', () => {
  // Bright saturated hexes & cool slate-50 must not trigger warm-cream-ground or stone-offwhite-ground
  const vividHexPage = `
    <section style={{ background: '#f43f5e', borderColor: '#f97316', color: '#facc15', backgroundColor: '#f8fafc' }}>
      <h1 className="font-serif">Quarterly Update</h1>
      <p>Read <em>this</em> report carefully.</p>
      <p className="font-mono uppercase text-xs">NOTES</p>
    </section>
  `;
  assert.equal(checkPaperEdition('Vivid.tsx', vividHexPage).length, 0);

  // Real warm cream hex + serif + in-heading italic still triggers
  const realCreamPaper = `
    <section style={{ background: '#faf8f5' }}>
      <h1 className="font-serif">Built for <em>slow</em> craft</h1>
      <p className="font-mono uppercase text-xs">01 / ESSAY</p>
    </section>
  `;
  assert.equal(checkPaperEdition('RealPaper.tsx', realCreamPaper).length, 1);

  // Overcorrection Studio: vivid hex, post-header clock, and date/decimal numbers must not false-positive
  const cleanApp = `
    <div style={{ accentColor: '#f43f5e' }}>
      <header><a href="/">App</a></header>
      <main>
        <h1 className="text-7xl tracking-tighter">Invoice Log</h1>
        <span className="font-mono"><time>05/12/2026</time></span>
        <td className="font-mono">01.05</td>
        <span>{now.toLocaleTimeString()}</span>
      </main>
    </div>
  `;
  assert.equal(checkOvercorrectionStudio('Invoices.tsx', cleanApp).length, 0);
});

test('checkDarkDevTool requires traffic lights for fake-terminal-chrome so plain dark CLI docs pass', () => {
  const plainCliDocs = `
    <section className="bg-zinc-950 border border-white/10">
      <pre>$ npm install @acme/cli</pre>
    </section>
  `;
  assert.equal(checkDarkDevTool('CliDocs.tsx', plainCliDocs).length, 0);
});

test('checkSlopCopy ignores JS arrow expressions and Astro frontmatter', () => {
  const jsArrow = `
    const fn = (a) => a.mood === "calm" && a.tone === "quiet";
    export const View = () => <div className="p-4">Dashboard</div>;
  `;
  assert.equal(checkSlopCopy('View.tsx', jsArrow).length, 0);

  const astroFrontmatter = `---
const notes = "calm quiet honest thoughtful";
const framing = "Fast, not slow. Direct rather than noisy.";
---
<main><h1>Release 2.4</h1></main>
`;
  assert.equal(checkSlopCopy('Page.astro', astroFrontmatter).length, 0);
});

test('checkReflexFontImport ignores unrelated CSS filenames and flags @fontsource imports', () => {
  const unrelated = `
    @import "./styles/synergy.css";
    @import "./components/outfit-card.css";
  `;
  assert.equal(checkReflexFontImport('app.css', unrelated).length, 0);

  const fontsource = `@import "@fontsource/space-grotesk/400.css";`;
  assert.equal(checkReflexFontImport('app.css', fontsource).length, 1);
});

test('checkNewFontImport flags rogue font imports under strict/creative, exempts theme/layout entries, and strict suppresses generic-dashboard-cues', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ui-posture-v2-'));
  try {
    const compFile = join(dir, 'PricingCard.tsx');
    const themeFile = join(dir, 'theme.css');
    const dashFile = join(dir, 'Dashboard.tsx');

    writeFileSync(
      compFile,
      `import { Inter } from 'next/font/google';\nexport const Card = () => <div>Hi</div>;\n`,
      'utf8'
    );
    writeFileSync(
      themeFile,
      `@font-face { font-family: 'BrandSans'; src: url('/brand.woff2'); }\n`,
      'utf8'
    );
    writeFileSync(
      dashFile,
      `
      <section className="dashboard grid grid-cols-4">
        <div className="stat-card">Total Revenue</div>
        <div className="kpi-card">Active Users</div>
      </section>
      `,
      'utf8'
    );

    assert.equal(checkNewFontImport(compFile, `import { Inter } from 'next/font/google';`).length, 1);
    assert.equal(checkNewFontImport(themeFile, `@font-face { font-family: 'Brand'; }`).length, 0);

    // Default posture is creative: flags new-font-import on component, exempts theme.css, flags generic-dashboard-cues
    const defScan = scanFiles([compFile, themeFile, dashFile]);
    assert.equal(defScan.findings.filter((f) => f.rule === 'new-font-import').length, 1);
    assert.equal(defScan.findings.filter((f) => f.rule === 'generic-dashboard-cues').length, 1);

    // Strict posture: flags new-font-import on component, suppresses generic-dashboard-cues
    const strictScan = scanFiles([compFile, themeFile, dashFile], { posture: 'strict' });
    assert.equal(strictScan.findings.filter((f) => f.rule === 'new-font-import').length, 1);
    assert.equal(strictScan.findings.filter((f) => f.rule === 'generic-dashboard-cues').length, 0);

    // Studio posture: allows new fonts (does not run new-font-import)
    const studioScan = scanFiles([compFile, themeFile], { posture: 'studio' });
    assert.equal(studioScan.findings.filter((f) => f.rule === 'new-font-import').length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checkBorderPlusWideShadow catches var() borders and exempts 1px low-alpha dark hairlines', () => {
  const varBorderCss = '.card { border: 1px solid var(--border); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.25); }';
  assert.equal(checkBorderPlusWideShadow('card.css', varBorderCss).length, 1);

  const darkHairlineCss = '.modal { border: 1px solid rgba(255, 255, 255, 0.08); box-shadow: 0 20px 48px rgba(0, 0, 0, 0.5); }';
  assert.equal(checkBorderPlusWideShadow('modal.css', darkHairlineCss).length, 0);

  const twHairline = '<div className="border border-white/10 shadow-2xl rounded-xl" />';
  assert.equal(checkBorderPlusWideShadow('Modal.tsx', twHairline).length, 0);
});

test('checkPositiveTabindex catches Astro/Svelte brace syntax', () => {
  assert.equal(checkPositiveTabindex('Nav.astro', '<button tabindex={2}>Next</button>').length, 1);
  assert.equal(checkPositiveTabindex('Nav.astro', '<button tabindex={0}>Next</button>').length, 0);
});

test('checkMobileInputZoom handles JSX arrow handlers, non-zoom input types, and non-subject CSS selectors', () => {
  assert.equal(
    checkMobileInputZoom('Search.tsx', '<input onChange={(e) => setQ(e.target.value)} className="text-sm" />').length,
    1
  );
  assert.equal(checkMobileInputZoom('Btn.tsx', '<input type="submit" className="text-sm" />').length, 0);

  const nonSubjectCss = `
    input + label { font-size: 13px; }
    input:focus ~ .hint { font-size: 12px; }
    input::placeholder { font-size: 13px; }
    input[type="submit"] { font-size: 13px; }
  `;
  assert.equal(checkMobileInputZoom('form.css', nonSubjectCss).length, 0);

  const subjectCss = `.search-bar input:focus { font-size: 14px; }`;
  assert.equal(checkMobileInputZoom('form.css', subjectCss).length, 1);
});

test('checkUnlabeledIconButton handles JSX arrow handlers, realistic long SVGs, and SVG <title>', () => {
  assert.equal(
    checkUnlabeledIconButton('Modal.tsx', '<button onClick={() => close()}><CloseIcon /></button>').length,
    1
  );

  const longSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">${'<path d="M1 1 L23 23" />'.repeat(16)}</svg>`;
  assert.ok(longSvg.length > 350);
  assert.equal(
    checkUnlabeledIconButton('Modal.tsx', `<button onClick={() => close()}>${longSvg}</button>`).length,
    1
  );

  const titledSvg = `<svg viewBox="0 0 24 24"><title>Close dialog</title><path d="M0 0" /></svg>`;
  assert.equal(
    checkUnlabeledIconButton('Modal.tsx', `<button onClick={() => close()}>${titledSvg}</button>`).length,
    0
  );
});

test('checkColorSchemeMissing requires dark in color-scheme and accepts meta color-scheme', () => {
  const lightOnlyScheme = [
    {
      file: 'theme.css',
      content: ':root { color-scheme: light; } [data-theme="dark"] { background-color: #0f1115; color: #fafafa; }',
    },
  ];
  assert.equal(checkColorSchemeMissing(lightOnlyScheme).length, 1);

  const metaScheme = [
    { file: 'Layout.astro', content: '<meta name="color-scheme" content="dark light" />' },
    { file: 'theme.css', content: '[data-theme="dark"] { background-color: #0f1115; color: #fafafa; }' },
  ];
  assert.equal(checkColorSchemeMissing(metaScheme).length, 0);
});
