import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { storeGithubKey } from './store-github-key.mjs';

const key = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64url') + '=';

function fixture(check) {
  const root = mkdtempSync(join(tmpdir(), 'cp317-github-key-'));
  const file = join(root, 'key');
  writeFileSync(file, key + '\n', { mode: 0o600 });
  try { check(file, root); } finally { rmSync(root, { recursive: true, force: true }); }
}

test('uploads only through stdin after verifying environment and absence of the secret', () => {
  fixture(file => {
    const calls = [];
    storeGithubKey('staging', file, (command, args, options) => {
      calls.push({ command, args, options });
      return { status: 0, stdout: args[0] === 'secret' && args[1] === 'list' ? '[]' : '{}' };
    });
    assert.equal(calls.length, 3);
    assert.equal(calls[2].options.input, key);
    assert.deepEqual(calls[2].args, ['secret', 'set', 'LOCAL_KEK_B64', '--repo', 'github.com/cp317-org/cp317', '--env', 'staging']);
    assert.ok(calls.every(call => !call.args.join(' ').includes(key)));
    assert.equal(readFileSync(file, 'utf8'), key + '\n');
  });
});

test('pins every GitHub operation to github.com even under another GH_HOST', t => {
  const previous = process.env.GH_HOST;
  process.env.GH_HOST = 'unrelated.example.test';
  t.after(() => { if (previous === undefined) delete process.env.GH_HOST; else process.env.GH_HOST = previous; });
  fixture(file => {
    storeGithubKey('production', file, (_, args) => {
      if (args[0] === 'api') {
        assert.equal(args[args.indexOf('--hostname') + 1], 'github.com');
        assert.ok(args.includes('repos/cp317-org/cp317/environments/production'));
      } else {
        assert.equal(args[args.indexOf('--repo') + 1], 'github.com/cp317-org/cp317');
      }
      return { status: 0, stdout: '[]' };
    });
  });
});

test('refuses an existing secret and unavailable environments without uploading', () => {
  fixture(file => {
    for (const unavailable of [false, true]) {
      let writes = 0;
      assert.throws(() => storeGithubKey('production', file, (_, args) => {
        if (args[1] === 'set') writes++;
        return { status: unavailable ? 1 : 0, stdout: '[{"name":"LOCAL_KEK_B64"}]', stderr: key };
      }), error => !error.message.includes(key));
      assert.equal(writes, 0);
    }
  });
});

test('rejects unsafe files and shared examples before contacting GitHub', () => {
  fixture((file, root) => {
    const never = () => { assert.fail('GitHub must not be called'); };
    chmodSync(file, 0o644);
    assert.throws(() => storeGithubKey('staging', file, never), /private/);
    chmodSync(file, 0o600);
    const link = join(root, 'link');
    symlinkSync(file, link);
    for (const path of [link, root, join(root, 'missing')]) {
      assert.throws(() => storeGithubKey('staging', path, never), /private/);
    }
    for (const invalid of ['private-invalid-key', Buffer.alloc(32).toString('base64'), Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')]) {
      writeFileSync(file, invalid);
      assert.throws(() => storeGithubKey('staging', file, never), error => !error.message.includes(invalid));
    }
  });
});

test('upload errors never echo CLI diagnostics or secret values', () => {
  fixture(file => {
    assert.throws(() => storeGithubKey('staging', file, (_, args) => ({
      status: args[1] === 'set' ? 1 : 0,
      stdout: '[]', stderr: key,
    })), error => !error.message.includes(key));
  });
});
