import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS_DIR = path.resolve(__dirname, '../skills/dev-test-and-screenshot/scripts');
const CHECK_SHOTS = path.join(SCRIPTS_DIR, 'check-shots.sh');
const UPLOAD_SCRIPT = path.join(SCRIPTS_DIR, 'upload-attachment.sh');

// Minimal valid 1x1 PNG (8-byte PNG signature + IHDR/IDAT/IEND).
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-test-shot-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('check-shots.sh', () => {
  it('accepts valid ticket-prefixed and generic scope-prefixed PNGs', () => {
    withTempDir((dir) => {
      fs.writeFileSync(path.join(dir, 'eng123-01-before-list.png'), VALID_PNG);
      fs.writeFileSync(path.join(dir, 'eng123-02-created-item.png'), VALID_PNG);
      fs.writeFileSync(path.join(dir, 'checkout-01-empty-cart.png'), VALID_PNG);

      const res = spawnSync('bash', [CHECK_SHOTS, dir], { encoding: 'utf8' });
      assert.equal(res.status, 0, res.stdout + res.stderr);
      assert.match(res.stdout, /SHOTS OK \(3 files\)/);
    });
  });

  it('rejects auth/login screen filenames, bad magic bytes, and numbering gaps', () => {
    withTempDir((dir) => {
      fs.writeFileSync(path.join(dir, 'pr42-01-login-form.png'), VALID_PNG);
      fs.writeFileSync(path.join(dir, 'pr42-03-dashboard.png'), Buffer.from('not-a-png'));

      const res = spawnSync('bash', [CHECK_SHOTS, dir], { encoding: 'utf8' });
      assert.equal(res.status, 3);
      assert.match(res.stdout, /auth\/switch screen in name/);
      assert.match(res.stdout, /not a real PNG/);
      assert.match(res.stdout, /numbering gap for pr42/);
    });
  });

  it('exits 3 on an empty directory', () => {
    withTempDir((dir) => {
      const res = spawnSync('bash', [CHECK_SHOTS, dir], { encoding: 'utf8' });
      assert.equal(res.status, 3);
      assert.match(res.stdout, /no \.png files/);
    });
  });
});

describe('upload-attachment.sh', () => {
  it('reports exact byte size for size subcommand', () => {
    withTempDir((dir) => {
      const file = path.join(dir, 'eng123-01-shot.png');
      fs.writeFileSync(file, VALID_PNG);
      const out = execFileSync('bash', [UPLOAD_SCRIPT, 'size', file], { encoding: 'utf8' }).trim();
      assert.equal(out, String(VALID_PNG.length));
    });
  });

  it('performs dry-run without leaking signed URL query string or header values', () => {
    withTempDir((dir) => {
      const file = path.join(dir, 'eng123-01-shot.png');
      const prep = path.join(dir, 'prepare.json');
      fs.writeFileSync(file, VALID_PNG);
      fs.writeFileSync(
        prep,
        JSON.stringify({
          assetUrl: 'https://uploads.linear.app/assets/abc.png',
          uploadRequest: {
            url: 'https://storage.example.com/bucket/obj?X-Amz-Signature=TOPSECRET',
            headers: [
              { key: 'Content-Type', value: 'image/png' },
              { key: 'x-amz-acl', value: 'SECRET_HEADER_VAL' },
            ],
          },
        })
      );

      const res = spawnSync('bash', [UPLOAD_SCRIPT, 'put', file, prep], { encoding: 'utf8' });
      assert.equal(res.status, 0, res.stdout + res.stderr);
      assert.match(res.stdout, /host=storage\.example\.com/);
      assert.match(res.stdout, /headers=Content-Type,x-amz-acl/);
      assert.match(res.stdout, /DRY-RUN/);
      assert.doesNotMatch(res.stdout, /TOPSECRET/);
      assert.doesNotMatch(res.stdout, /SECRET_HEADER_VAL/);
    });
  });
});
