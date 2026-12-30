import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { inspectImageBuffer, runValidation } from '../skills/create-illustration/scripts/check-illustrations.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, '../skills/create-illustration/scripts/check-illustrations.mjs');

function makeSyntheticPng(width, height) {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeSyntheticJpeg(width, height) {
  // SOI + SOF0 segment with valid length + EOI
  const buf = Buffer.alloc(19);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xc0; // SOF0
  buf.writeUInt16BE(11, 4); // segment length
  buf[6] = 8; // precision
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 3; // components
  buf[17] = 0xff;
  buf[18] = 0xd9; // EOI
  return buf;
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-illustrations-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('inspectImageBuffer parses PNG and JPEG dimensions deterministically', () => {
  const png = inspectImageBuffer(makeSyntheticPng(1376, 768));
  assert.equal(png.format, 'png');
  assert.equal(png.width, 1376);
  assert.equal(png.height, 768);

  const jpg = inspectImageBuffer(makeSyntheticJpeg(1280, 720));
  assert.equal(jpg.format, 'jpeg');
  assert.equal(jpg.width, 1280);
  assert.equal(jpg.height, 720);

  const bad = inspectImageBuffer(Buffer.from('not an image at all'));
  assert.ok(bad.error);
});

test('passes full validation when manifest parity and 16:9 images are valid', () => {
  withTempDir((dir) => {
    const manifestPath = path.join(dir, 'manifest.json');
    const manifest = {
      title: 'DIY Sleeve Guide',
      language: 'pt-BR',
      aspectRatio: '16:9',
      materials: [
        {
          id: 'epe-5mm',
          label: 'Manta EPE aluminizada 5mm',
          visualSpec: 'smooth silver foil laminated to 5mm white EPE foam',
          inInventory: true,
        },
        {
          id: 'foam-tape',
          label: 'Fita de espuma 15mm',
          visualSpec: 'dark-gray self-adhesive foam weatherstripping roll',
          inInventory: true,
        },
        {
          id: 'ac-unit',
          label: 'Portable AC unit',
          visualSpec: 'white upright portable air conditioner',
          inInventory: false,
        },
      ],
      panels: [
        { file: '01-materiais.jpg', kind: 'inventory', title: 'Materials', materialIds: ['epe-5mm', 'foam-tape'] },
        { file: '02-passos.png', kind: 'steps', title: 'Steps', materialIds: ['epe-5mm', 'foam-tape', 'ac-unit'] },
      ],
    };

    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    fs.writeFileSync(path.join(dir, '01-materiais.jpg'), makeSyntheticJpeg(1376, 768));
    fs.writeFileSync(path.join(dir, '02-passos.png'), makeSyntheticPng(1280, 720));

    const result = runValidation({
      dir,
      manifest: manifestPath,
      planOnly: false,
      aspect: null,
      minWidth: 800,
      minHeight: 450,
    });

    assert.equal(result.ok, true);
    assert.equal(result.imageCount, 2);
    assert.equal(result.issueCount, 0);
  });
});

test('catches step material omitted from inventory flat-lay (1-to-1 BoM parity)', () => {
  withTempDir((dir) => {
    const manifestPath = path.join(dir, 'manifest.json');
    const manifest = {
      title: 'Broken Inventory Guide',
      aspectRatio: '16:9',
      materials: [
        { id: 'epe-5mm', label: 'Manta EPE 5mm', visualSpec: 'foil + 5mm foam', inInventory: true },
        { id: 'foam-tape', label: 'Fita de espuma', visualSpec: 'dark-gray foam tape', inInventory: true },
      ],
      panels: [
        { file: '01-materiais.jpg', kind: 'inventory', title: 'Materials', materialIds: ['epe-5mm'] },
        { file: '02-janela.jpg', kind: 'steps', title: 'Window', materialIds: ['epe-5mm', 'foam-tape'] },
      ],
    };

    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

    const result = runValidation({
      dir: null,
      manifest: manifestPath,
      planOnly: true,
      aspect: null,
      minWidth: 800,
      minHeight: 450,
    });

    assert.equal(result.ok, false);
    const codes = new Set(result.issues.map((i) => i.code));
    assert.ok(codes.has('MISSING_FROM_INVENTORY'));
    assert.ok(codes.has('STEP_MATERIAL_NOT_IN_INVENTORY'));
  });
});

test('catches wrong aspect ratio, corrupt files, and numbering gaps', () => {
  withTempDir((dir) => {
    fs.writeFileSync(path.join(dir, '01-square.png'), makeSyntheticPng(1000, 1000));
    fs.writeFileSync(path.join(dir, '03-corrupt.jpg'), Buffer.from('garbage-bytes-not-a-jpeg'));

    const result = runValidation({
      dir,
      manifest: null,
      planOnly: false,
      aspect: '16:9',
      minWidth: 800,
      minHeight: 450,
    });

    assert.equal(result.ok, false);
    const codes = new Set(result.issues.map((i) => i.code));
    assert.ok(codes.has('ASPECT_RATIO_MISMATCH'));
    assert.ok(codes.has('INVALID_IMAGE'));
    assert.ok(codes.has('SEQUENCE_GAP'));
  });
});

test('CLI exits 0 in --plan-only mode on a valid manifest and emits JSON', () => {
  withTempDir((dir) => {
    const manifestPath = path.join(dir, 'manifest.json');
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        title: 'Plan Check',
        aspectRatio: '16:9',
        materials: [{ id: 'tape', label: 'Silver tape', visualSpec: 'silver duct tape roll' }],
        panels: [{ file: '01-materiais.jpg', kind: 'inventory', materialIds: ['tape'] }],
      })
    );

    const stdout = execFileSync(process.execPath, [CLI, '--manifest', manifestPath, '--plan-only', '--json'], {
      encoding: 'utf8',
    });
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.mode, 'plan-only');
  });
});

test('CLI executes main() when invoked through a symlinked skill directory', () => {
  withTempDir((dir) => {
    const manifestPath = path.join(dir, 'manifest.json');
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        title: 'Symlink Check',
        aspectRatio: '16:9',
        materials: [{ id: 'tape', label: 'Silver tape', visualSpec: 'silver duct tape roll' }],
        panels: [{ file: '01-materiais.jpg', kind: 'inventory', materialIds: ['tape'] }],
      })
    );
    const skillLink = path.join(dir, 'create-illustration-link');
    fs.symlinkSync(path.resolve(__dirname, '../skills/create-illustration'), skillLink, 'dir');
    const symlinkCli = path.join(skillLink, 'scripts', 'check-illustrations.mjs');

    const stdout = execFileSync(process.execPath, [symlinkCli, '--manifest', manifestPath, '--plan-only', '--json'], {
      encoding: 'utf8',
    });
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.mode, 'plan-only');
  });
});
