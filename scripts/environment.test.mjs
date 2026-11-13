import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ensureLocalEnvironment } from './environment.mjs';

test('first startup generates a secret and later starts preserve local configuration', () => {
  const root = mkdtempSync(join(tmpdir(), 'cp317-env-'));
  try {
    writeFileSync(join(root, '.env.example'), 'DJANGO_SECRET_KEY=GENERATE_LOCAL_SECRET\nLOCAL_KEK_B64=GENERATE_LOCAL_KEK\n');
    assert.equal(ensureLocalEnvironment(root), true);
    const generated = readFileSync(join(root, '.env'), 'utf8');
    assert.match(generated, /^DJANGO_SECRET_KEY=[a-f0-9]{64}\nLOCAL_KEK_B64=[A-Za-z0-9_-]{43}=\n$/);
    assert.equal(Buffer.from(generated.match(/LOCAL_KEK_B64=(.+)/)[1], 'base64url').length, 32);
    assert.equal(ensureLocalEnvironment(root), false);
    assert.equal(readFileSync(join(root, '.env'), 'utf8'), generated);
    writeFileSync(join(root, '.env'), 'TEAMMATE_CONFIGURATION=keep-me\n');
    assert.equal(ensureLocalEnvironment(root), false);
    assert.equal(readFileSync(join(root, '.env'), 'utf8'), 'TEAMMATE_CONFIGURATION=keep-me\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
