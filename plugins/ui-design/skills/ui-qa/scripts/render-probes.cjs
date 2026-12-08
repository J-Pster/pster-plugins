#!/usr/bin/env node
// Adapted from nutlope/hallmark (skills/hallmark/scripts/sloplint-render.mjs, MIT License).
//
// Mechanized headless browser render probes for UI QA:
//   1. Text vs effective background & pixel-behind contrast (WCAG AA + gradient stops)
//   2. Real keyboard Tab-walk :focus-visible ring visibility & >=3:1 contrast
//   3. elementFromPoint text-occlusion & hidden-content (prefers-reduced-motion) probe
//   4. 375px mobile viewport horizontal spill, clipped table columns & content drop
//
// Usage:
//   node render-probes.cjs <url-or-html-or-config.cjs ...>
//                          [--json] [--out <dir>] [--storage-state <auth.json>]
//                          [--fail-on fail|warn|never] [--tabs <n>]
//
// Needs `playwright-core` and Chrome/Chromium (or CHROME_PATH=).
// Env: CHROME_PATH, HEADED=1

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const CHROMES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
];

const isUrl = (t) => /^https?:\/\//i.test(t);
const slug = (s) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'home';

function parseArgs(argv) {
  const opts = {
    json: false,
    outDir: path.join(process.cwd(), 'out', 'render-probes'),
    storageState: null,
    failOn: 'fail',
    maxTabs: 24,
  };
  const targets = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--out') opts.outDir = path.resolve(argv[++i]);
    else if (arg === '--storage-state') opts.storageState = path.resolve(argv[++i]);
    else if (arg === '--fail-on') opts.failOn = argv[++i];
    else if (arg === '--tabs') opts.maxTabs = Math.max(1, Number(argv[++i]) || 24);
    else targets.push(arg);
  }
  if (!['fail', 'warn', 'never'].includes(opts.failOn)) {
    throw new Error('--fail-on must be fail, warn or never.');
  }
  if (!targets.length) {
    throw new Error(
      'usage: node render-probes.cjs <url-or-html-or-config.cjs ...> [--json] [--out <dir>] [--storage-state <file>] [--fail-on fail|warn|never] [--tabs <n>]'
    );
  }
  return { opts, targets };
}

function resolveTargets(rawTargets, cliStorageState) {
  const entries = [];
  let storageState = cliStorageState;
  for (const raw of rawTargets) {
    if (isUrl(raw)) {
      entries.push({ name: raw, url: raw });
      continue;
    }
    const abs = path.resolve(raw);
    if (/\.(?:cjs|js|json)$/i.test(abs)) {
      const cfg = require(abs);
      if (!cfg.baseURL && !(cfg.routes || []).some(isUrl)) {
        throw new Error(`config ${raw} requires baseURL`);
      }
      if (!storageState && cfg.storageState) {
        storageState = path.resolve(path.dirname(abs), cfg.storageState);
      }
      const routes = cfg.routes || ['/'];
      for (const route of routes) {
        const href = isUrl(route) ? route : new URL(route, cfg.baseURL).href;
        entries.push({ name: route, url: href });
      }
      for (const [name, f] of Object.entries(cfg.flows || {})) {
        const href = isUrl(f.route) ? f.route : new URL(f.route, cfg.baseURL).href;
        entries.push({ name, url: href });
      }
      continue;
    }
    if (!fs.existsSync(abs)) {
      throw new Error(`target not found: ${raw}`);
    }
    entries.push({ name: raw, url: pathToFileURL(abs).href });
  }
  return { entries, storageState };
}

async function launchBrowser() {
  const { chromium } = require('playwright-core');
  const headless = process.env.HEADED !== '1';
  const executablePath = [process.env.CHROME_PATH, ...CHROMES].find((p) => p && fs.existsSync(p));
  if (executablePath) {
    return chromium.launch({ executablePath, headless });
  }
  try {
    return await chromium.launch({ channel: 'chrome', headless });
  } catch {
    return chromium.launch({ headless });
  }
}

function contrastRatio(a, b) {
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const Y = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const x = Y(a);
  const y = Y(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

async function settleFrames(page) {
  await page
    .evaluate(async () => {
      if (document.fonts && document.fonts.status !== 'loaded') {
        await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))]);
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    })
    .catch(() => {});
}

async function hideStyles(el, entries) {
  const saved = await el.evaluate((node, pairs) => {
    const previous = {
      hadStyle: node.hasAttribute('style'),
      props: pairs.map(([k]) => [k, node.style.getPropertyValue(k), node.style.getPropertyPriority(k)]),
    };
    for (const [k, v] of pairs) node.style.setProperty(k, v, 'important');
    return previous;
  }, entries);
  return () =>
    el
      .evaluate((node, previous) => {
        for (const [k, value, priority] of previous.props) {
          if (value) node.style.setProperty(k, value, priority);
          else node.style.removeProperty(k);
        }
        if (!previous.hadStyle && !node.style.length) {
          node.getAttribute('style');
          node.removeAttribute('style');
        }
      }, saved)
      .catch(() => {});
}

async function samplePixelBehind(page, probeId) {
  const HIDE = [
    ['color', 'transparent'],
    ['text-shadow', 'none'],
    ['-webkit-text-stroke-width', '0'],
    ['text-decoration-color', 'transparent'],
  ];
  let el;
  let restore;
  try {
    el = await page.$(`[data-uiqa-probe="${probeId}"]`);
    if (!el) return null;
    restore = await hideStyles(el, HIDE);
    const clip = await el.evaluate((node) => {
      node.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = node.getBoundingClientRect();
      const x = Math.max(0, r.left);
      const y = Math.max(0, r.top);
      return {
        x,
        y,
        width: Math.min(r.right, window.innerWidth) - x,
        height: Math.min(r.bottom, window.innerHeight) - y,
      };
    });
    if (!clip || clip.width < 2 || clip.height < 2) return null;
    await settleFrames(page);
    const buf = await page.screenshot({ clip });
    const b64 = buf.toString('base64');
    return await page.evaluate(async (pngB64) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + pngB64;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      const ch = [[], [], []];
      for (let i = 0; i < d.length; i += 4) {
        ch[0].push(d[i]);
        ch[1].push(d[i + 1]);
        ch[2].push(d[i + 2]);
      }
      return ch.map((arr) => arr.sort((p, q) => p - q)[arr.length >> 1] / 255);
    }, b64);
  } catch {
    return null;
  } finally {
    if (restore) await restore();
    if (el) await el.dispose().catch(() => {});
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
  }
}

async function samplePixelsAroundRing(page, ring) {
  let handle;
  let restore;
  try {
    handle = await page.evaluateHandle(() => {
      let el = document.activeElement;
      if (el) {
        const b = el.getBoundingClientRect();
        if (b.width < 4 || b.height < 4) el = (el.labels && el.labels[0]) || el.closest('label') || el.parentElement;
      }
      return el;
    });
    const el = handle.asElement();
    if (!el) return null;
    restore = await hideStyles(el, [
      ['outline-style', 'none'],
      ['box-shadow', 'none'],
    ]);
    await settleFrames(page);
    const vw = await page.evaluate(() => [window.innerWidth, window.innerHeight]);
    const x = Math.max(0, ring.rect.x - ring.pad);
    const y = Math.max(0, ring.rect.y - ring.pad);
    const clip = {
      x,
      y,
      width: Math.min(vw[0], ring.rect.x + ring.rect.w + ring.pad) - x,
      height: Math.min(vw[1], ring.rect.y + ring.rect.h + ring.pad) - y,
    };
    if (clip.width < 4 || clip.height < 4) return null;
    const buf = await page.screenshot({ clip });
    const b64 = buf.toString('base64');
    return await page.evaluate(
      async (pngB64, inner) => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + pngB64;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, c.width, c.height).data;
        const ch = [[], [], []];
        for (let py = 0; py < c.height; py += 1) {
          for (let px = 0; px < c.width; px += 1) {
            if (px >= inner.l && px < inner.r && py >= inner.t && py < inner.b) continue;
            const i = (py * c.width + px) * 4;
            ch[0].push(d[i]);
            ch[1].push(d[i + 1]);
            ch[2].push(d[i + 2]);
          }
        }
        if (!ch[0].length) return null;
        return ch.map((arr) => arr.sort((p, q) => p - q)[arr.length >> 1] / 255);
      },
      b64,
      { l: ring.rect.x - x, t: ring.rect.y - y, r: ring.rect.x - x + ring.rect.w, b: ring.rect.y - y + ring.rect.h }
    );
  } catch {
    return null;
  } finally {
    if (restore) await restore();
    if (handle) await handle.dispose().catch(() => {});
  }
}

async function probeContrast(page, widthLabel) {
  const candidates = await page.evaluate(() => {
    const out = [];
    const describe = (el) => {
      let s = el.tagName.toLowerCase();
      if (el.id) s += '#' + el.id;
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
      if (cls.length) s += '.' + cls.join('.');
      const tid = el.getAttribute('data-testid');
      if (tid) s += `[data-testid=${JSON.stringify(tid)}]`;
      return s;
    };
    const visible = (el) => {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };
    const cvs = document.createElement('canvas');
    cvs.width = 1;
    cvs.height = 1;
    const ctx = cvs.getContext('2d', { willReadFrequently: true });
    const toRgb = (str) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = 'rgba(0, 0, 0, 0)';
      ctx.fillStyle = str;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return { r: d[0] / 255, g: d[1] / 255, b: d[2] / 255, a: d[3] / 255 };
    };
    const parseColor = (s) => {
      if (!s || s === 'transparent') return null;
      const m = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(s.trim());
      if (m) return { r: +m[1] / 255, g: +m[2] / 255, b: +m[3] / 255, a: m[4] == null ? 1 : +m[4] };
      const alpha = /\/\s*([\d.]+%?)\s*\)$/.exec(s);
      const c = toRgb(s);
      if (alpha) c.a = alpha[1].endsWith('%') ? parseFloat(alpha[1]) / 100 : parseFloat(alpha[1]);
      return c;
    };
    const over = (top, base) => ({
      r: top.r * top.a + base.r * (1 - top.a),
      g: top.g * top.a + base.g * (1 - top.a),
      b: top.b * top.a + base.b * (1 - top.a),
      a: 1,
    });
    const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
    const ratio = (a, b) => {
      const la = lum(a);
      const lb = lum(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };

    const effectiveBg = (el) => {
      const layers = [];
      let opaque = null;
      let hasBgImage = false;
      for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
        const cs = getComputedStyle(node);
        if (/url\(/i.test(cs.backgroundImage)) hasBgImage = true;
        const c = parseColor(cs.backgroundColor);
        if (c && c.a >= 0.9) {
          opaque = c;
          break;
        }
        if (c && c.a > 0.01) layers.unshift(c);
      }
      if (!opaque) {
        const docBg = parseColor(getComputedStyle(document.documentElement).backgroundColor);
        const bodyBg = parseColor(getComputedStyle(document.body).backgroundColor);
        opaque = docBg && docBg.a >= 0.9 ? docBg : bodyBg && bodyBg.a > 0 ? bodyBg : { r: 1, g: 1, b: 1, a: 1 };
      }
      let bg = opaque;
      for (const layer of layers) bg = over(layer, bg);
      return { bg, hasBgImage };
    };

    const gradientStops = (el, base) => {
      const outStops = [];
      for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
        const cs = getComputedStyle(node);
        if (/gradient/i.test(cs.backgroundImage)) {
          const layers = [];
          let depth = 0;
          let cur = '';
          for (const ch of cs.backgroundImage) {
            if (ch === '(') depth += 1;
            if (ch === ')') depth -= 1;
            if (ch === ',' && depth === 0) {
              layers.push(cur);
              cur = '';
            } else {
              cur += ch;
            }
          }
          layers.push(cur);
          const sizes = cs.backgroundSize.split(',');
          for (const [li, layer] of layers.entries()) {
            const bh = /\s([\d.]+)px\s*$/.exec((sizes[li] || sizes[0] || '').trim());
            if (bh && parseFloat(bh[1]) <= 6) continue;
            if (!/^\s*(?:linear|radial|conic)-gradient/i.test(layer) || /[\s,(]\d(?:\.\d+)?px\b/.test(layer)) continue;
            for (const m of layer.matchAll(/(?:oklch|oklab|lab|lch|rgba?|hsla?|color)\([^()]*\)|#[0-9a-fA-F]{3,8}\b/g)) {
              outStops.push(over(toRgb(m[0]), base));
            }
          }
        }
        const c = parseColor(cs.backgroundColor);
        if (c && c.a >= 0.9) break;
      }
      return outStops;
    };

    let probeSeq = 0;
    const seen = new Set();
    for (const el of document.querySelectorAll('body *')) {
      if (out.length >= 16) break;
      if (!visible(el) || el.closest('svg, [aria-hidden="true"]')) continue;
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
      if (!hasText) continue;
      const cs = getComputedStyle(el);
      const fg = parseColor(cs.color);
      if (!fg || fg.a < 0.9) continue;
      const key = describe(el);
      if (seen.has(key)) continue;

      const size = parseFloat(cs.fontSize) || 16;
      const weight = parseInt(cs.fontWeight, 10) || 400;
      const large = size >= 24 || (size >= 18 && weight >= 700);
      const threshold = large ? 3.0 : 4.5;
      const { bg, hasBgImage } = effectiveBg(el);
      const stops = gradientStops(el, bg);

      if (stops.length) {
        const rs = stops.map((s) => ratio(fg, s));
        const worst = Math.min(...rs);
        const best = Math.max(...rs);
        if (best < threshold - 0.05) {
          seen.add(key);
          probeSeq += 1;
          el.setAttribute('data-uiqa-probe', String(probeSeq));
          out.push({
            probe: 'contrast',
            severity: 'fail',
            selector: key,
            probeId: probeSeq,
            fg: [fg.r, fg.g, fg.b],
            threshold,
            message: `Contrast ${best.toFixed(2)}:1 at best over gradient behind ${key} (needs ${threshold}:1).`,
          });
          continue;
        }
        if (worst < threshold - 0.05) {
          seen.add(key);
          probeSeq += 1;
          el.setAttribute('data-uiqa-probe', String(probeSeq));
          out.push({
            probe: 'contrast',
            severity: 'warn',
            selector: key,
            probeId: probeSeq,
            fg: [fg.r, fg.g, fg.b],
            threshold,
            message: `Contrast drops to ${worst.toFixed(2)}:1 over gradient stop behind ${key} (needs ${threshold}:1).`,
          });
          continue;
        }
      }

      const r = ratio(fg, bg);
      if (r < threshold - 0.05 || hasBgImage) {
        seen.add(key);
        probeSeq += 1;
        el.setAttribute('data-uiqa-probe', String(probeSeq));
        out.push({
          probe: 'contrast',
          severity: r < threshold - 0.05 ? 'fail' : 'check-pixel',
          selector: key,
          probeId: probeSeq,
          fg: [fg.r, fg.g, fg.b],
          threshold,
          computedRatio: Number(r.toFixed(2)),
          message: `Computed contrast ${r.toFixed(2)}:1 < ${threshold}:1 on ${key}.`,
        });
      }
    }

    // Input/field edge >= 3:1 check (reported as warn to avoid false-fails on intentional subtle card borders)
    for (const f of document.querySelectorAll('input, textarea, select')) {
      if (!visible(f)) continue;
      if (f.tagName === 'INPUT' && !/^(text|email|search|tel|url|password|number|date|time)$/i.test(f.type)) continue;
      const { bg: around } = effectiveBg(f.parentElement || document.body);
      const fill = parseColor(getComputedStyle(f).backgroundColor);
      let best = fill ? ratio(over(fill, around), around) : 1;
      const cs = getComputedStyle(f);
      for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
        if (parseFloat(cs[`border${side}Width`]) >= 1 && cs[`border${side}Style`] !== 'none') {
          const bc = parseColor(cs[`border${side}Color`]);
          if (bc) best = Math.max(best, ratio(over(bc, around), around));
        }
      }
      if (best < 2.95) {
        out.push({
          probe: 'contrast',
          severity: 'warn',
          selector: describe(f),
          probeId: null,
          message: `Input boundary contrast is ${best.toFixed(2)}:1 (< 3.0:1 WCAG 1.4.11) on ${describe(f)}.`,
        });
      }
    }
    return out;
  });

  const findings = [];
  for (const item of candidates) {
    if (item.probeId != null) {
      const pxBg = await samplePixelBehind(page, item.probeId);
      if (pxBg) {
        const real = contrastRatio(item.fg, pxBg);
        if (real >= item.threshold - 0.05) continue;
        findings.push({
          probe: 'contrast',
          severity: 'fail',
          viewport: widthLabel,
          selector: item.selector,
          message: `[${widthLabel}] Pixel-behind contrast ${real.toFixed(2)}:1 < ${item.threshold}:1 on ${item.selector}.`,
        });
        continue;
      }
    }
    if (item.severity === 'check-pixel') continue;
    findings.push({
      probe: 'contrast',
      severity: item.severity,
      viewport: widthLabel,
      selector: item.selector,
      message: `[${widthLabel}] ${item.message}`,
    });
  }
  await page
    .evaluate(() => {
      for (const n of document.querySelectorAll('[data-uiqa-probe]')) n.removeAttribute('data-uiqa-probe');
    })
    .catch(() => {});
  return findings;
}

async function probeFocusWalk(page, maxTabs) {
  const findings = [];
  const stickyBottom = await page.evaluate(() => {
    window.scrollTo(0, 0);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    let bottom = 0;
    for (const el of document.querySelectorAll('header, nav, [class*="sticky"], [class*="header"]')) {
      const cs = getComputedStyle(el);
      if (!/fixed|sticky/.test(cs.position)) continue;
      const r = el.getBoundingClientRect();
      if (r.top <= 40 && r.height > 8 && r.height < 200) bottom = Math.max(bottom, r.bottom);
    }
    return bottom;
  });

  const seen = new Set();
  for (let i = 0; i < maxTabs; i += 1) {
    await page.keyboard.press('Tab');
    await settleFrames(page);
    const ring = await page.evaluate((headerBottom) => {
      let el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return null;
      const box = el.getBoundingClientRect();
      if (box.width < 4 || box.height < 4) el = (el.labels && el.labels[0]) || el.closest('label') || el.parentElement;
      if (!el) return null;

      let sel = el.tagName.toLowerCase();
      if (el.id) sel += '#' + el.id;
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
      if (cls.length) sel += '.' + cls.join('.');
      const tid = el.getAttribute('data-testid');
      if (tid) sel += `[data-testid=${JSON.stringify(tid)}]`;

      const inHeader = (() => {
        for (let p = el; p && p !== document.body; p = p.parentElement) {
          if (/fixed|sticky/.test(getComputedStyle(p).position)) return true;
        }
        return false;
      })();
      const r = el.getBoundingClientRect();
      const hiddenUnderSticky = !inHeader && headerBottom > 0 && r.top < headerBottom - 1 && r.bottom > 0;

      const prevTransition = el.style.getPropertyValue('transition');
      const prevPriority = el.style.getPropertyPriority('transition');
      el.style.setProperty('transition', 'none', 'important');
      const cs = getComputedStyle(el);
      const restoreTrans = () => {
        if (prevTransition) el.style.setProperty('transition', prevTransition, prevPriority);
        else el.style.removeProperty('transition');
      };

      if (cs.outlineStyle === 'none' || !(parseFloat(cs.outlineWidth) > 0)) {
        const active = document.activeElement;
        const chain = [];
        for (let n = el, k = 0; n && n !== document.body && k < 5; n = n.parentElement, k += 1) chain.push(n);
        const snap = () =>
          chain
            .flatMap((n) =>
              [null, '::before', '::after'].map((ps) => {
                const c = getComputedStyle(n, ps);
                return [
                  c.outlineStyle,
                  c.outlineWidth,
                  c.boxShadow,
                  c.borderTopColor,
                  c.borderBottomColor,
                  c.borderLeftColor,
                  c.borderRightColor,
                  c.borderBottomWidth,
                  c.backgroundColor,
                  c.backgroundImage,
                  c.color,
                  c.textDecorationLine,
                  c.opacity,
                ].join('|');
              })
            )
            .join('~');
        const focused = snap();
        active.blur();
        const rest = snap();
        active.focus({ preventScroll: true });
        restoreTrans();
        return { key: sel, bare: focused === rest, ratio: null, hiddenUnderSticky };
      }

      const cv = document.createElement('canvas');
      cv.width = 1;
      cv.height = 1;
      const cx = cv.getContext('2d', { willReadFrequently: true });
      const rgb = (str) => {
        cx.clearRect(0, 0, 1, 1);
        cx.fillStyle = 'rgba(0, 0, 0, 0)';
        cx.fillStyle = str;
        cx.fillRect(0, 0, 1, 1);
        const d = cx.getImageData(0, 0, 1, 1).data;
        return [d[0] / 255, d[1] / 255, d[2] / 255, d[3] / 255];
      };
      const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      const Y = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
      let node = parseFloat(cs.outlineOffset) < 0 ? el : el.parentElement;
      let bg = null;
      for (; node && node !== document.documentElement; node = node.parentElement) {
        const c = rgb(getComputedStyle(node).backgroundColor);
        if (c[3] >= 0.9) {
          bg = c;
          break;
        }
      }
      if (!bg) {
        const b = rgb(getComputedStyle(document.body).backgroundColor);
        bg = b[3] > 0 ? b : [1, 1, 1, 1];
      }
      const outline = rgb(cs.outlineColor);
      restoreTrans();
      if (outline[3] < 0.5) return { key: sel, bare: false, ratio: null, hiddenUnderSticky };
      const ratio = (Math.max(Y(outline), Y(bg)) + 0.05) / (Math.min(Y(outline), Y(bg)) + 0.05);
      const pad = Math.max(0, parseFloat(cs.outlineOffset)) + parseFloat(cs.outlineWidth) + 3;
      return {
        key: sel,
        bare: false,
        ring: outline.slice(0, 3),
        ratio,
        rect: { x: r.left, y: r.top, w: r.width, h: r.height },
        pad,
        hiddenUnderSticky,
      };
    }, stickyBottom);

    if (!ring) continue;
    if (seen.has(ring.key)) break;
    seen.add(ring.key);

    if (ring.hiddenUnderSticky) {
      findings.push({
        probe: 'focus-ring',
        severity: 'warn',
        viewport: '1440x900',
        selector: ring.key,
        message: `[1440x900] Focused element ${ring.key} sits under sticky/fixed header (add scroll-margin-top).`,
      });
    }
    if (ring.bare) {
      findings.push({
        probe: 'focus-ring',
        severity: 'fail',
        viewport: '1440x900',
        selector: ring.key,
        message: `[1440x900] No visible :focus-visible ring or state change on ${ring.key}.`,
      });
      continue;
    }
    if (ring.ratio != null && ring.ratio < 2.95) {
      const pxBg = await samplePixelsAroundRing(page, ring);
      const finalRatio = pxBg ? contrastRatio(ring.ring, pxBg) : ring.ratio;
      if (finalRatio < 2.95) {
        findings.push({
          probe: 'focus-ring',
          severity: 'fail',
          viewport: '1440x900',
          selector: ring.key,
          message: `[1440x900] Focus ring contrast ${finalRatio.toFixed(2)}:1 < 3.0:1 against surrounding pixels on ${ring.key}.`,
        });
      }
    }
  }
  return findings;
}

async function probeTextOcclusion(page) {
  return page.evaluate(async () => {
    const out = [];
    const describe = (el) => {
      let s = el.tagName.toLowerCase();
      if (el.id) s += '#' + el.id;
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
      if (cls.length) s += '.' + cls.join('.');
      return s;
    };
    const vis = (el) => {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 3 && r.height > 3;
    };
    const pinned = (el) => {
      for (let p = el; p && p !== document.body; p = p.parentElement) {
        if (/fixed|sticky/.test(getComputedStyle(p).position)) return true;
      }
      return false;
    };
    const unseen = (el) => {
      const cs = getComputedStyle(el);
      return (
        parseFloat(cs.opacity) < 0.05 ||
        (/^(?:transparent|rgba\(0,\s*0,\s*0,\s*0\))$/.test(cs.backgroundColor) &&
          cs.backgroundImage === 'none' &&
          !(el.innerText || '').trim() &&
          !/^(?:IMG|svg|CANVAS|VIDEO|PICTURE)$/.test(el.tagName) &&
          !el.querySelector('img, svg, canvas, video'))
      );
    };

    const runs = [];
    let total = 0;
    let hidden = 0;
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let t = tw.nextNode(); t; t = tw.nextNode()) {
      const host = t.parentElement;
      const txt = t.textContent.trim();
      if (
        !txt ||
        !host ||
        host.closest('script, style, noscript, svg, [aria-hidden="true"], nav, header, dialog, [popover], [role="menu"], details:not([open]), [hidden]')
      ) {
        continue;
      }
      if (getComputedStyle(host).display === 'none') continue;
      total += txt.length;
      let gone = false;
      for (let p = host; p && p !== document.body; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (cs.display === 'none') {
          gone = null;
          break;
        }
        if (cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) gone = true;
      }
      if (gone === null) {
        total -= txt.length;
        continue;
      }
      if (gone) {
        hidden += txt.length;
        continue;
      }
      if (vis(host)) runs.push({ t, host });
    }
    if (total > 500 && hidden > 150 && hidden / total > 0.3) {
      out.push({
        probe: 'text-occlusion',
        severity: 'fail',
        viewport: '1440x900',
        selector: 'body',
        message: `[1440x900] ${Math.round((100 * hidden) / total)}% of page text remains hidden at opacity:0/visibility:hidden after load.`,
      });
    }

    const hitSet = new Set();
    const docH = document.documentElement.scrollHeight;
    for (let y = 0; y < docH && out.length < 5; y += Math.max(200, window.innerHeight - 100)) {
      window.scrollTo(0, y);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      for (const { t, host } of runs) {
        if (out.length >= 5) break;
        if (pinned(host)) continue;
        const rg = document.createRange();
        rg.selectNodeContents(t);
        for (const q of rg.getClientRects()) {
          if (q.width < 6 || q.height < 6) continue;
          const cx = q.left + q.width / 2;
          const cy = q.top + q.height / 2;
          if (cy < 0 || cy >= window.innerHeight || cx < 0 || cx >= window.innerWidth) continue;
          const ghost = getComputedStyle(host).pointerEvents === 'none';
          if (ghost) host.style.setProperty('pointer-events', 'auto', 'important');
          const top = document.elementFromPoint(cx, cy);
          if (ghost) host.style.removeProperty('pointer-events');
          if (!top || top === host || host.contains(top) || top.contains(host) || pinned(top) || unseen(top)) continue;
          const tr = top.getBoundingClientRect();
          if (!(cx >= tr.left && cx <= tr.right && cy >= tr.top && cy <= tr.bottom)) {
            const clearPseudo = (ps) =>
              /^(?:none|normal)$/.test(ps.content) ||
              (/^(?:transparent|rgba\(0,\s*0,\s*0,\s*0\))$/.test(ps.backgroundColor) && ps.backgroundImage === 'none');
            if (clearPseudo(getComputedStyle(top, '::after')) && clearPseudo(getComputedStyle(top, '::before'))) continue;
          }
          const key = `${describe(top)}->${describe(host)}`;
          if (hitSet.has(key)) break;
          hitSet.add(key);
          out.push({
            probe: 'text-occlusion',
            severity: 'fail',
            viewport: '1440x900',
            selector: describe(host),
            message: `[1440x900] Text in ${describe(host)} is occluded by ${describe(top)} at (${Math.round(cx)}, ${Math.round(cy)}).`,
          });
          break;
        }
      }
    }
    window.scrollTo(0, 0);
    return out;
  });
}

async function probeMobileLayout(page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await settleFrames(page);
  await page
    .evaluate(() => {
      window.__uiqaDesktopVisible = [
        ...document.querySelectorAll('p, li, h1, h2, h3, h4, dd, td, blockquote, figcaption'),
      ].filter((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return (
          cs.display !== 'none' &&
          cs.visibility !== 'hidden' &&
          r.width > 1 &&
          r.height > 1 &&
          !el.closest('nav, header, dialog, [hidden], [aria-hidden="true"]')
        );
      });
    })
    .catch(() => {});

  await page.setViewportSize({ width: 375, height: 812 });
  await settleFrames(page);

  return page.evaluate(() => {
    const out = [];
    const describe = (el) => {
      let s = el.tagName.toLowerCase();
      if (el.id) s += '#' + el.id;
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
      if (cls.length) s += '.' + cls.join('.');
      return s;
    };
    const visible = (el) => {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };

    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      out.push({
        probe: 'mobile-spill',
        severity: 'fail',
        viewport: '375x812',
        selector: 'html',
        message: `[375x812] Horizontal overflow: scrollWidth ${document.documentElement.scrollWidth}px > viewport ${window.innerWidth}px.`,
      });
    } else {
      const clippedByAncestor = (el) => {
        for (let q = el.parentElement; q && q !== document.body && q !== document.documentElement; q = q.parentElement) {
          const cs = getComputedStyle(q);
          if (/hidden|clip|auto|scroll/.test(`${cs.overflowX} ${cs.overflow}`)) return true;
        }
        return false;
      };
      const spill = [...document.querySelectorAll('body *')].find((el) => {
        if (!visible(el) || getComputedStyle(el).position === 'fixed' || el.closest('svg') || clippedByAncestor(el)) return false;
        const r = el.getBoundingClientRect();
        return r.right > window.innerWidth + 2 || r.left < -2;
      });
      if (spill) {
        const r = spill.getBoundingClientRect();
        const px = Math.round(Math.max(r.right - window.innerWidth, -r.left));
        out.push({
          probe: 'mobile-spill',
          severity: 'fail',
          viewport: '375x812',
          selector: describe(spill),
          message: `[375x812] ${describe(spill)} spills ${px}px past the 375px viewport (masked by ancestor clip).`,
        });
      }
    }

    for (const table of document.querySelectorAll('table')) {
      if (!visible(table) || !table.rows[0]) continue;
      const offCells = [...table.rows[0].cells].filter((cell) => {
        const r = cell.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && r.left >= window.innerWidth - 2;
      });
      if (offCells.length >= 2) {
        out.push({
          probe: 'mobile-spill',
          severity: 'warn',
          viewport: '375x812',
          selector: describe(table),
          message: `[375x812] Table ${describe(table)} pushes ${offCells.length} columns off-screen.`,
        });
      }
    }

    const flat = (t) => (t || '').replace(/\s+/g, ' ').trim();
    const shown = flat(document.body.innerText);
    const gone = (window.__uiqaDesktopVisible || []).filter((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (!(cs.display === 'none' || cs.visibility === 'hidden' || r.width < 1 || r.height < 1)) return false;
      const t = flat(el.textContent);
      return t.length > 12 && !shown.includes(t);
    });
    const droppedWords = gone.reduce((n, el) => n + flat(el.textContent).split(' ').length, 0);
    if (droppedWords >= 40) {
      out.push({
        probe: 'mobile-spill',
        severity: 'warn',
        viewport: '375x812',
        selector: describe(gone[0]),
        message: `[375x812] ${droppedWords} desktop words disappear at 375px (first hidden block: ${describe(gone[0])}).`,
      });
    }
    return out;
  });
}

async function inspectTarget(browser, target, opts, storageState) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: storageState && fs.existsSync(storageState) ? storageState : undefined,
  });
  const page = await ctx.newPage();
  const findings = [];
  let error = null;

  try {
    await page.emulateMedia({ reducedMotion: 'reduce' }).catch(() => {});
    const resp = await page.goto(target.url, {
      waitUntil: isUrl(target.url) ? 'networkidle' : 'load',
      timeout: 30000,
    });
    if (resp && isUrl(target.url) && !resp.ok() && resp.status() !== 304) {
      throw new Error(`HTTP ${resp.status()} from ${target.url}`);
    }
    await settleFrames(page);

    findings.push(...(await probeContrast(page, '1440x900')));
    findings.push(...(await probeFocusWalk(page, opts.maxTabs)));
    findings.push(...(await probeTextOcclusion(page)));
    findings.push(...(await probeMobileLayout(page)));
    findings.push(...(await probeContrast(page, '375x812')));
  } catch (e) {
    error = e.message.split('\n')[0];
  } finally {
    await ctx.close().catch(() => {});
  }

  return {
    name: target.name,
    url: target.url,
    error,
    findings,
  };
}

function writeReports(outDir, results) {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(results, null, 2));
  const lines = [
    '# Render QA Probes',
    '',
    '| Target | Fails | Warnings | Error |',
    '| --- | --- | --- | --- |',
  ];
  for (const r of results) {
    const fails = r.findings.filter((f) => f.severity === 'fail').length;
    const warns = r.findings.filter((f) => f.severity === 'warn').length;
    lines.push(`| ${r.name} | ${fails} | ${warns} | ${r.error || '-'} |`);
  }
  for (const r of results) {
    lines.push('', `## ${r.name}`, '', `URL \`${r.url}\``);
    if (r.error) lines.push('', `**Error:** ${r.error}`);
    if (!r.findings.length) {
      lines.push('', 'No probe findings.');
      continue;
    }
    for (const f of r.findings) {
      lines.push(`- [${f.severity.toUpperCase()}] \`${f.probe}\` \`${f.selector}\`: ${f.message}`);
    }
  }
  fs.writeFileSync(path.join(outDir, 'report.md'), lines.join('\n') + '\n');
}

async function main() {
  const { opts, targets } = parseArgs(process.argv.slice(2));
  const { entries, storageState } = resolveTargets(targets, opts.storageState);
  const browser = await launchBrowser();
  const results = [];

  try {
    for (const entry of entries) {
      const r = await inspectTarget(browser, entry, opts, storageState);
      results.push(r);
      if (!opts.json) {
        const fails = r.findings.filter((f) => f.severity === 'fail').length;
        const warns = r.findings.filter((f) => f.severity === 'warn').length;
        const mark = r.error ? '!' : fails ? '×' : '✓';
        console.log(`${mark} ${r.name}: ${fails} fail(s), ${warns} warn(s)${r.error ? ` (${r.error})` : ''}`);
        for (const f of r.findings) {
          console.log(`  [${f.severity}] ${f.probe}: ${f.message}`);
        }
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }

  writeReports(opts.outDir, results);

  const totalFails = results.reduce((n, r) => n + r.findings.filter((f) => f.severity === 'fail').length + (r.error ? 1 : 0), 0);
  const totalWarns = results.reduce((n, r) => n + r.findings.filter((f) => f.severity === 'warn').length, 0);
  const code =
    opts.failOn === 'never' ? 0 : totalFails > 0 ? 1 : opts.failOn === 'warn' && totalWarns > 0 ? 1 : 0;

  if (opts.json) {
    console.log(JSON.stringify({ summary: { targets: results.length, fails: totalFails, warns: totalWarns }, results, exitCode: code }, null, 2));
  } else {
    console.log(`\n${path.relative(process.cwd(), path.join(opts.outDir, 'report.md'))}`);
  }
  process.exit(code);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
