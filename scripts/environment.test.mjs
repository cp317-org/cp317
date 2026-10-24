import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ensureLocalEnvironment } from './environment.mjs';

test('first startup generates a secret and later starts preserve local configuration', () => {
  const root = mkdtempSync(join(tmpdir(), 'cp317-env-'));
  try {
    writeFileSync(join(root, '.env.example'), 'DJANGO_SECRET_KEY=GENERATE_LOCAL_SECRET\n');
    assert.equal(ensureLocalEnvironment(root), true);
    assert.match(readFileSync(join(root, '.env'), 'utf8'), /^DJANGO_SECRET_KEY=[a-f0-9]{64}\n$/);
    writeFileSync(join(root, '.env'), 'TEAMMATE_CONFIGURATION=keep-me\n');
    assert.equal(ensureLocalEnvironment(root), false);
    assert.equal(readFileSync(join(root, '.env'), 'utf8'), 'TEAMMATE_CONFIGURATION=keep-me\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
