#!/usr/bin/env node
/**
 * Deterministic validator for Gemini illustration series:
 *   1. Validates manifest.json schema and 1-to-1 Bill-of-Materials parity
 *      (every material depicted in step panels must appear in the inventory panel).
 *   2. Validates generated image files: existence, PNG/JPEG/WebP magic bytes,
 *      parsed dimensions, aspect ratio, and gapless 01..N sequential naming.
 *
 * Zero external dependencies (Node 20+ stdlib only).
 *
 * Exit codes:
 *   0 - All checks passed
 *   1 - One or more validation checks failed
 *   2 - CLI usage or I/O parse error
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const SEQ_PREFIX = /^(\d{2})-[a-z0-9][a-z0-9-]*\.(png|jpe?g|webp)$/i;
const DEFAULT_MIN_WIDTH = 800;
const DEFAULT_MIN_HEIGHT = 450;
// Allows standard 16:9 generations (e.g., 1376x768 = 1.7917, 1408x768 = 1.8333, 1280x720 = 1.7778)
const ASPECT_TOLERANCE = 0.08;

function usage() {
  return [
    'Usage: node check-illustrations.mjs [options]',
    '',
    'Options:',
    '  --dir <path>         Directory containing sequential illustration files (01-*.jpg, ...)',
    '  --manifest <path>    Path to manifest.json with locked materials and panel list',
    '  --plan-only          Validate manifest parity only (do not require image files on disk)',
    '  --aspect <W:H|any>   Expected aspect ratio (default: manifest.aspectRatio or 16:9)',
    '  --min-width <px>     Minimum image width in pixels (default: 800)',
    '  --min-height <px>    Minimum image height in pixels (default: 450)',
    '  --json               Emit structured JSON report',
    '  -h, --help           Show this help',
  ].join('\n');
}

function parseArgs(argv) {
  const opts = {
    dir: null,
    manifest: null,
    planOnly: false,
    aspect: null,
    minWidth: DEFAULT_MIN_WIDTH,
    minHeight: DEFAULT_MIN_HEIGHT,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--plan-only') {
      opts.planOnly = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--dir' || arg === '--manifest' || arg === '--aspect' || arg === '--min-width' || arg === '--min-height') {
      const val = argv[i + 1];
      if (!val || val.startsWith('--')) {
        throw new Error(`Missing value for ${arg}`);
      }
      i += 1;
      if (arg === '--dir') opts.dir = val;
      else if (arg === '--manifest') opts.manifest = val;
      else if (arg === '--aspect') opts.aspect = val;
      else if (arg === '--min-width') opts.minWidth = Number.parseInt(val, 10);
      else if (arg === '--min-height') opts.minHeight = Number.parseInt(val, 10);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!opts.help) {
    if (!opts.dir && !opts.manifest) {
      throw new Error('Provide at least --dir <path> or --manifest <path>');
    }
    if (opts.planOnly && !opts.manifest) {
      throw new Error('--plan-only requires --manifest <path>');
    }
    if (!Number.isFinite(opts.minWidth) || opts.minWidth <= 0) {
      throw new Error('--min-width must be a positive integer');
    }
    if (!Number.isFinite(opts.minHeight) || opts.minHeight <= 0) {
      throw new Error('--min-height must be a positive integer');
    }
  }

  return opts;
}

function parseAspectRatio(raw) {
  if (!raw || raw === 'any') return null;
  const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(raw).trim());
  if (!match) {
    throw new Error(`Invalid aspect ratio "${raw}" (expected W:H like 16:9 or "any")`);
  }
  const w = Number.parseFloat(match[1]);
  const h = Number.parseFloat(match[2]);
  if (w <= 0 || h <= 0) {
    throw new Error(`Invalid aspect ratio "${raw}": values must be positive`);
  }
  return w / h;
}

/**
 * Pure zero-dependency image header parser supporting PNG, JPEG, and WebP.
 */
export function inspectImageBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) {
    return { error: 'File too small to be a valid image' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    const chunkType = buf.toString('ascii', 12, 16);
    if (chunkType !== 'IHDR') {
      return { error: `PNG missing leading IHDR chunk (found "${chunkType}")` };
    }
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return { format: 'png', width, height, bytes: buf.length };
  }

  // JPEG: FF D8 FF ... SOF0..SOF15 (excluding DHT=C4, JPG=C8, DAC=CC)
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let offset = 2;
    while (offset + 4 <= buf.length) {
      while (offset < buf.length && buf[offset] === 0xff) offset += 1;
      if (offset >= buf.length) break;
      const marker = buf[offset];
      offset += 1;

      // Standalone markers without length
      if (marker === 0xd9 || marker === 0xda) break;
      if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;

      if (offset + 2 > buf.length) break;
      const segmentLen = buf.readUInt16BE(offset);
      if (segmentLen < 2 || offset + segmentLen > buf.length) {
        return { error: 'Corrupt JPEG segment length' };
      }

      const isSof =
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc;
      if (isSof) {
        if (offset + 7 > buf.length) return { error: 'Truncated JPEG SOF header' };
        const height = buf.readUInt16BE(offset + 3);
        const width = buf.readUInt16BE(offset + 5);
        return { format: 'jpeg', width, height, bytes: buf.length };
      }
      offset += segmentLen;
    }
    return { error: 'JPEG missing SOF dimension header' };
  }

  // WebP: RIFF....WEBP + VP8 / VP8L / VP8X
  if (
    buf.length >= 30 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X') {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { format: 'webp', width, height, bytes: buf.length };
    }
    if (chunk === 'VP8 ' && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      return { format: 'webp', width, height, bytes: buf.length };
    }
    if (chunk === 'VP8L' && buf[20] === 0x2f) {
      const bits = buf.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return { format: 'webp', width, height, bytes: buf.length };
    }
    return { error: `Unsupported or corrupt WebP chunk "${chunk}"` };
  }

  return { error: 'Unrecognized image signature (expected PNG, JPEG, or WebP)' };
}

function validateSequence(filenames, issues, sourceLabel) {
  const numbers = [];
  for (const name of filenames) {
    const m = SEQ_PREFIX.exec(name);
    if (!m) {
      issues.push({
        code: 'INVALID_FILENAME',
        target: name,
        message: `${sourceLabel}: "${name}" must match NN-slug.(png|jpg|jpeg|webp) using lowercase kebab-case`,
      });
      continue;
    }
    numbers.push({ num: Number.parseInt(m[1], 10), name });
  }

  numbers.sort((a, b) => a.num - b.num);
  const seen = new Set();
  for (let i = 0; i < numbers.length; i += 1) {
    const { num, name } = numbers[i];
    if (seen.has(num)) {
      issues.push({
        code: 'DUPLICATE_SEQUENCE',
        target: name,
        message: `${sourceLabel}: duplicate sequence prefix ${String(num).padStart(2, '0')} on "${name}"`,
      });
    }
    seen.add(num);
  }

  const uniqueSorted = [...seen].sort((a, b) => a - b);
  for (let i = 0; i < uniqueSorted.length; i += 1) {
    const expected = i + 1;
    if (uniqueSorted[i] !== expected) {
      issues.push({
        code: 'SEQUENCE_GAP',
        target: String(expected).padStart(2, '0'),
        message: `${sourceLabel}: numbering gap or wrong start — expected prefix ${String(expected).padStart(2, '0')}, found ${String(uniqueSorted[i]).padStart(2, '0')}`,
      });
      break;
    }
  }
}

export function validateManifest(manifest, issues) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    issues.push({ code: 'INVALID_MANIFEST', target: 'manifest', message: 'Manifest root must be a JSON object' });
    return;
  }

  if (!Array.isArray(manifest.materials) || manifest.materials.length === 0) {
    issues.push({ code: 'EMPTY_MATERIALS', target: 'materials', message: 'Manifest must declare a non-empty materials[] registry' });
    return;
  }

  if (!Array.isArray(manifest.panels) || manifest.panels.length === 0) {
    issues.push({ code: 'EMPTY_PANELS', target: 'panels', message: 'Manifest must declare a non-empty panels[] list' });
    return;
  }

  const materialMap = new Map();
  for (const mat of manifest.materials) {
    if (!mat || typeof mat.id !== 'string' || !mat.id.trim()) {
      issues.push({ code: 'INVALID_MATERIAL', target: 'materials', message: 'Every material requires a non-empty string id' });
      continue;
    }
    if (materialMap.has(mat.id)) {
      issues.push({ code: 'DUPLICATE_MATERIAL_ID', target: mat.id, message: `Duplicate material id "${mat.id}"` });
      continue;
    }
    if (typeof mat.label !== 'string' || !mat.label.trim()) {
      issues.push({ code: 'MISSING_MATERIAL_LABEL', target: mat.id, message: `Material "${mat.id}" requires a non-empty label` });
    }
    if (typeof mat.visualSpec !== 'string' || !mat.visualSpec.trim()) {
      issues.push({ code: 'MISSING_VISUAL_SPEC', target: mat.id, message: `Material "${mat.id}" requires a non-empty visualSpec to lock appearance across panels` });
    }
    materialMap.set(mat.id, mat);
  }

  const panelFiles = [];
  const inventoryIds = new Set();
  const hasInventoryPanel = manifest.panels.some((p) => p && (p.kind === 'inventory' || p.kind === 'flatlay'));
  const usedAnywhere = new Set();

  for (const panel of manifest.panels) {
    if (!panel || typeof panel.file !== 'string' || !panel.file.trim()) {
      issues.push({ code: 'INVALID_PANEL', target: 'panels', message: 'Every panel requires a non-empty file name' });
      continue;
    }
    panelFiles.push(panel.file);

    const ids = Array.isArray(panel.materialIds) ? panel.materialIds : [];
    const isInventory = panel.kind === 'inventory' || panel.kind === 'flatlay';

    for (const id of ids) {
      if (!materialMap.has(id)) {
        issues.push({
          code: 'UNKNOWN_MATERIAL',
          target: panel.file,
          message: `Panel "${panel.file}" references unknown materialId "${id}" not declared in materials[]`,
        });
        continue;
      }
      usedAnywhere.add(id);
      if (isInventory) inventoryIds.add(id);
    }
  }

  validateSequence(panelFiles, issues, 'manifest.panels');

  if (hasInventoryPanel) {
    // 1. Every inInventory material must appear in the inventory flat-lay panel
    for (const [id, mat] of materialMap) {
      if (mat.inInventory !== false && !inventoryIds.has(id)) {
        issues.push({
          code: 'MISSING_FROM_INVENTORY',
          target: id,
          message: `Material "${id}" (${mat.label ?? ''}) is missing from the inventory/flatlay panel`,
        });
      }
    }

    // 2. Every material depicted in step panels (unless inInventory: false) must exist in the inventory panel
    for (const panel of manifest.panels) {
      if (!panel || panel.kind === 'inventory' || panel.kind === 'flatlay') continue;
      for (const id of Array.isArray(panel.materialIds) ? panel.materialIds : []) {
        const mat = materialMap.get(id);
        if (mat && mat.inInventory !== false && !inventoryIds.has(id)) {
          issues.push({
            code: 'STEP_MATERIAL_NOT_IN_INVENTORY',
            target: panel.file,
            message: `Panel "${panel.file}" depicts material "${id}" which is not shown in the inventory flat-lay`,
          });
        }
      }
    }
  }

  for (const [id] of materialMap) {
    if (!usedAnywhere.has(id)) {
      issues.push({
        code: 'ORPHAN_MATERIAL',
        target: id,
        message: `Material "${id}" is declared in materials[] but not used by any panel`,
      });
    }
  }
}

export function runValidation(opts) {
  const issues = [];
  const checkedImages = [];
  let manifest = null;

  if (opts.manifest) {
    let raw;
    try {
      raw = fs.readFileSync(opts.manifest, 'utf8');
    } catch (err) {
      throw new Error(`Cannot read manifest "${opts.manifest}": ${err.message}`);
    }
    try {
      manifest = JSON.parse(raw);
    } catch (err) {
      throw new Error(`Invalid JSON in manifest "${opts.manifest}": ${err.message}`);
    }
    validateManifest(manifest, issues);
  }

  const targetAspectRaw = opts.aspect ?? manifest?.aspectRatio ?? '16:9';
  const targetAspect = parseAspectRatio(targetAspectRaw);

  if (!opts.planOnly && opts.dir) {
    if (!fs.existsSync(opts.dir) || !fs.statSync(opts.dir).isDirectory()) {
      throw new Error(`Directory not found: ${opts.dir}`);
    }

    let filenames;
    if (manifest && Array.isArray(manifest.panels) && manifest.panels.length > 0) {
      filenames = manifest.panels.map((p) => p?.file).filter((f) => typeof f === 'string');
    } else {
      filenames = fs
        .readdirSync(opts.dir)
        .filter((f) => IMAGE_EXTS.has(path.extname(f).toLowerCase()))
        .sort();
      if (filenames.length === 0) {
        issues.push({
          code: 'NO_IMAGES',
          target: opts.dir,
          message: `No PNG/JPEG/WebP images found in ${opts.dir}`,
        });
      } else {
        validateSequence(filenames, issues, opts.dir);
      }
    }

    for (const file of filenames) {
      const fullPath = path.join(opts.dir, file);
      if (!fs.existsSync(fullPath)) {
        issues.push({
          code: 'MISSING_IMAGE',
          target: file,
          message: `Expected image file not found: ${fullPath}`,
        });
        continue;
      }

      const buf = fs.readFileSync(fullPath);
      const meta = inspectImageBuffer(buf);
      if (meta.error) {
        issues.push({
          code: 'INVALID_IMAGE',
          target: file,
          message: `${file}: ${meta.error}`,
        });
        continue;
      }

      const ratio = meta.width / meta.height;
      checkedImages.push({
        file,
        format: meta.format,
        width: meta.width,
        height: meta.height,
        aspectRatio: Number(ratio.toFixed(3)),
        bytes: meta.bytes,
      });

      if (meta.width < opts.minWidth || meta.height < opts.minHeight) {
        issues.push({
          code: 'LOW_RESOLUTION',
          target: file,
          message: `${file}: ${meta.width}x${meta.height} is below minimum ${opts.minWidth}x${opts.minHeight}`,
        });
      }

      if (targetAspect !== null && Math.abs(ratio - targetAspect) > ASPECT_TOLERANCE) {
        issues.push({
          code: 'ASPECT_RATIO_MISMATCH',
          target: file,
          message: `${file}: aspect ratio ${ratio.toFixed(3)} (${meta.width}x${meta.height}) deviates from expected ${targetAspectRaw} (${targetAspect.toFixed(3)} ± ${ASPECT_TOLERANCE})`,
        });
      }
    }
  }

  return {
    ok: issues.length === 0,
    mode: opts.planOnly ? 'plan-only' : 'full',
    aspectTarget: targetAspectRaw,
    imageCount: checkedImages.length,
    images: checkedImages,
    issueCount: issues.length,
    issues,
  };
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Usage error: ${err.message}\n\n${usage()}`);
    process.exit(2);
  }

  if (opts.help) {
    console.log(usage());
    process.exit(0);
  }

  let report;
  try {
    report = runValidation(opts);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(2);
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (report.ok) {
    console.log(
      `OK (${report.mode}): ${report.imageCount} image(s) verified, 0 issue(s).`
    );
  } else {
    console.error(`FAILED (${report.issueCount} issue(s)):`);
    for (const issue of report.issues) {
      console.error(`  - [${issue.code}] ${issue.message}`);
    }
  }

  process.exit(report.ok ? 0 : 1);
}

function isCliEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isCliEntrypoint()) {
  main();
}
