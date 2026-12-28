import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  apcaLc,
  auditTokenFile,
  cielabL,
  evaluatePair,
  extractThemeMapsFromCss,
  parseColor,
  rgbToOklch,
  wcagContrast,
} from '../skills/ui-design/scripts/contrast-audit.mjs';

const SCRIPT_PATH = resolve(
  fileURLToPath(import.meta.url),
  '..',
  '..',
  'skills',
  'ui-design',
  'scripts',
  'contrast-audit.mjs'
);

test('parseColor supports hex, rgb, rgba, hsl, and oklch', () => {
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor('#1b1c1f'), { r: 27, g: 28, b: 31, a: 1 });
  assert.deepEqual(parseColor('rgba(0, 0, 0, 0.5)'), { r: 0, g: 0, b: 0, a: 0.5 });
  assert.deepEqual(parseColor('hsl(0, 0%, 100%)'), { r: 255, g: 255, b: 255, a: 1 });
  const ok = parseColor('oklch(0.95 0.005 250)');
  assert.ok(ok && ok.r > 230 && ok.g > 230 && ok.b > 230);
});

test('WCAG, APCA, CIELAB L*, and OKLCH L match canonical reference values', () => {
  const black = parseColor('#000000');
  const white = parseColor('#ffffff');
  assert.equal(Number(wcagContrast(black, white).toFixed(2)), 21.0);
  assert.ok(apcaLc(black, white) > 105);
  assert.ok(apcaLc(white, black) < -105);
  assert.equal(Math.round(cielabL(white)), 100);
  assert.equal(Math.round(cielabL(black)), 0);
  assert.ok(Math.abs(rgbToOklch(white).L - 1) < 0.001);
});

test('evaluatePair catches white-on-white collapse and anti-2000s ERP regressions', () => {
  const collapsedSurface = evaluatePair('#f7f7f8', '#ffffff', 'surface-bordered');
  assert.equal(collapsedSurface.status, 'fail');
  assert.ok(collapsedSurface.metrics.deltaLabL < 3);

  const overcastSurface = evaluatePair('#eef0f3', '#ffffff', 'surface-bordered');
  assert.equal(overcastSurface.status, 'warn');
  assert.ok(overcastSurface.reasons.some((r) => r.includes('overcast')));

  const modernCanvas = evaluatePair('#f3f4f6', '#ffffff', 'surface-bordered');
  assert.equal(modernCanvas.status, 'pass');
  assert.ok(modernCanvas.metrics.deltaLabL >= 3.5);
  assert.ok(modernCanvas.metrics.degradedDeltaLabL >= 2.5);

  const borderlessTray = evaluatePair('#e9ebee', '#ffffff', 'surface-borderless');
  assert.equal(borderlessTray.status, 'pass');

  const xpSteelBlue = evaluatePair('#e5eaf1', '#ffffff', 'surface-borderless');
  assert.equal(xpSteelBlue.status, 'warn');
  assert.ok(xpSteelBlue.reasons.some((r) => r.includes('Steel-blue')));

  const theadTint = evaluatePair('#f6f7f9', '#ffffff', 'surface-tint');
  assert.equal(theadTint.status, 'pass');

  const faintBorder = evaluatePair('#e8e9ec', '#ffffff', 'border');
  assert.equal(faintBorder.status, 'fail');

  const modernBorder = evaluatePair('#dcdde0', '#ffffff', 'border');
  assert.equal(modernBorder.status, 'pass');

  const wireframeButton = evaluatePair('#808792', '#ffffff', 'button-border');
  assert.equal(wireframeButton.status, 'warn');
  assert.ok(wireframeButton.reasons.some((r) => r.includes('wireframe')));

  const modernButtonBorder = evaluatePair('#d0d3d8', '#ffffff', 'button-border');
  assert.equal(modernButtonBorder.status, 'pass');

  const faintControl = evaluatePair('#d4d4d8', '#ffffff', 'control-border', { suggest: true });
  assert.equal(faintControl.status, 'fail');
  assert.ok(faintControl.suggestion && faintControl.suggestion.metrics.wcag >= 3.0);

  const passingControl = evaluatePair('#888b91', '#ffffff', 'control-border');
  assert.equal(passingControl.status, 'pass');
});

test('extractThemeMapsFromCss resolves var() aliases across light and dark blocks', () => {
  const css = `
    :root[data-theme="light"] {
      --bg: #eef0f3;
      --panel: #ffffff;
      --surface-muted: var(--bg);
      --border: #cbd0d8;
      --control-border: #8c939e;
      --text: #181a1f;
      --text-muted: #555a64;
    }
    :root[data-theme="dark"] {
      --bg: #1f2226;
      --panel: #272b30;
      --text: #eceff2;
    }
  `;
  const themes = extractThemeMapsFromCss(css);
  assert.equal(themes.light['surface-muted'], '#eef0f3');
  assert.equal(themes.dark.panel, '#272b30');
});

test('extractThemeMapsFromCss ignores :not(.light-theme) negations and CLI rejects 0-pair runs', () => {
  const css = `
    :root[data-theme="light"] { --bg: #eef0f3; --panel: #ffffff; }
    @media (prefers-color-scheme: dark) {
      :root:not([data-theme]):not(.light-theme) { --bg: #111111; --panel: #222222; }
    }
  `;
  const themes = extractThemeMapsFromCss(css);
  assert.equal(themes.light.bg, '#eef0f3');

  // Mid-tone background fallback in suggestPassingColor (#6b7280 -> white passes at 4.82:1)
  const mid = evaluatePair('#777777', '#6b7280', 'text-muted', { suggest: true });
  assert.equal(mid.status, 'fail');
  assert.ok(mid.suggestion && mid.suggestion.metrics.wcag >= 4.5);

  const dir = mkdtempSync(join(tmpdir(), 'contrast-empty-'));
  try {
    const emptyFile = join(dir, 'empty.scss');
    writeFileSync(emptyFile, ':root[data-theme="dark"] { --bg: #1f2226; }', 'utf8');
    let exitCode = 0;
    try {
      execFileSync('node', [SCRIPT_PATH, '--tokens', emptyFile, '--theme', 'light'], { encoding: 'utf8' });
    } catch (err) {
      exitCode = err.status;
    }
    assert.equal(exitCode, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('auditTokenFile and CLI exit 0 on passing theme and 1 on failing theme', () => {
  const dir = mkdtempSync(join(tmpdir(), 'contrast-audit-'));
  try {
    const passFile = join(dir, 'pass.scss');
    writeFileSync(
      passFile,
      `:root[data-theme="light"] {
        --bg: #f3f4f6;
        --panel: #ffffff;
        --surface-muted: #f6f7f9;
        --kanban-column-bg: #e9ebee;
        --sidebar-bg: #ffffff;
        --sidebar-active-bg: #eceef0;
        --border: #dcdde0;
        --data-table-border: #d4d6db;
        --border-subtle: rgba(24, 26, 31, 0.085);
        --button-border: #d0d3d8;
        --control-border: #888b91;
        --text: #181a1f;
        --text-muted: #555860;
        --primary-text: #1d4ed8;
      }`,
      'utf8'
    );

    const results = auditTokenFile(passFile, { theme: 'light' });
    assert.ok(results.length >= 14);
    assert.equal(results.filter((r) => r.status !== 'pass').length, 0, JSON.stringify(results, null, 2));

    const cliOut = execFileSync('node', [SCRIPT_PATH, '--tokens', passFile, '--theme', 'light', '--json'], {
      encoding: 'utf8',
    });
    const parsed = JSON.parse(cliOut);
    assert.equal(parsed.summary.fail, 0);

    let failExit = 0;
    try {
      execFileSync('node', [SCRIPT_PATH, '--pair', '#f7f7f8:#ffffff:surface', '--json'], { encoding: 'utf8' });
    } catch (err) {
      failExit = err.status;
    }
    assert.equal(failExit, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
