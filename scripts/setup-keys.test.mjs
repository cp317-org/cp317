import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkLocalDatabase, setupKeys } from './setup-keys.mjs';

function fixture(t, contents) {
  const root = mkdtempSync(join(tmpdir(), 'cp317-setup-keys-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, '.env.example'), 'DJANGO_SECRET_KEY=GENERATE_LOCAL_SECRET\nLOCAL_KEK_B64=GENERATE_LOCAL_KEK\n');
  if (contents !== undefined) writeFileSync(join(root, '.env'), contents, { mode: 0o600 });
  return root;
}
const read = root => readFileSync(join(root, '.env'), 'utf8');
const noCheck = () => assert.fail('Database must not be contacted.');
const silent = { env: {}, log: () => {}, spawn: (_command, args) => ({ status: 0, stdout: args.includes('inspect') ? 'unix:///local/docker.sock' : '' }) };

test('fresh setup generates private environment once and never rotates it', t => {
  const root = fixture(t);
  assert.equal(setupKeys(root, { ...silent, checkDatabase: noCheck }), 'created');
  const first = read(root);
  assert.match(first, /LOCAL_KEK_B64=[A-Za-z0-9_-]{43}=/);
  assert.equal(statSync(join(root, '.env')).mode & 0o777, 0o600);
  assert.equal(setupKeys(root, { ...silent, checkDatabase: noCheck }), 'configured');
  assert.equal(read(root), first);
});

test('missing environment plus existing volume or failed volume lookup never creates a key', t => {
  for (const volumeResult of [{ status: 0, stdout: 'cp317_postgres_data\n' }, { status: 1, stderr: 'private-diagnostic' }]) {
    const root = fixture(t);
    assert.throws(() => setupKeys(root, { ...silent, checkDatabase: noCheck, spawn: (_command, args) =>
      args.includes('inspect') ? { status: 0, stdout: 'unix:///local/docker.sock' } : volumeResult,
    }), error => /original|Cannot inspect/.test(error.message) && !error.message.includes('private-diagnostic'));
    assert.equal(existsSync(join(root, '.env')), false);
  }
});

test('every existing key assignment including empty placeholders and file sources is preserved', t => {
  for (const line of ['LOCAL_KEK_B64=', 'LOCAL_KEK_B64=GENERATE_LOCAL_KEK', ' export LOCAL_KEK_B64 = existing-secret',
    'LOCAL_KEK_B64_FILE=', 'LOCAL_KEK_B64_FILE=/private/key', 'LOCAL_KEK_B64']) {
    const root = fixture(t, line + '\nOTHER=unchanged\n');
    const before = read(root);
    const output = [];
    assert.equal(setupKeys(root, { ...silent, log: message => output.push(message), checkDatabase: noCheck }), 'configured');
    assert.equal(read(root), before);
    assert.match(output.join(''), /already exists/);
    assert.ok(!output.join('').includes('existing-secret'));
  }
});

test('inherited key assignments are never replaced or echoed', t => {
  const root = fixture(t, 'OTHER=unchanged\n');
  for (const env of [{ LOCAL_KEK_B64: '' }, { LOCAL_KEK_B64_FILE: 'private-path' }]) {
    assert.equal(setupKeys(root, { ...silent, env, checkDatabase: noCheck }), 'configured');
    assert.equal(read(root), 'OTHER=unchanged\n');
  }
});

test('missing key is appended only after check, preserving bytes and CRLF settings', t => {
  const original = '# local settings\r\nDJANGO_DEBUG=true\r\nGEMINI_API_KEY=original-provider-value';
  const root = fixture(t, original);
  let checks = 0;
  const output = [];
  assert.equal(setupKeys(root, { ...silent, log: message => output.push(message), checkDatabase: (checkedRoot, contents) => {
    checks += 1;
    assert.equal(checkedRoot, root);
    assert.equal(contents, original);
    assert.equal(read(root), original);
  } }), 'appended');
  assert.equal(checks, 1);
  const actual = read(root);
  assert.ok(actual.startsWith(original));
  const key = actual.slice(original.length).match(/^\r\nLOCAL_KEK_B64=([A-Za-z0-9_-]{43}=)\r\n$/)?.[1];
  assert.equal(Buffer.from(key, 'base64url').length, 32);
  assert.ok(!output.join('').includes(key));
  assert.ok(!output.join('').includes('original-provider-value'));
  assert.equal(setupKeys(root, { ...silent, checkDatabase: noCheck }), 'configured');
  assert.equal(read(root), actual);
});

test('database refusal or error leaves the entire environment untouched and releases lock', t => {
  const root = fixture(t, 'OTHER=original\n');
  assert.throws(() => setupKeys(root, { ...silent, checkDatabase: () => { throw new Error('database refused'); } }));
  assert.equal(read(root), 'OTHER=original\n');
  assert.equal(existsSync(join(root, '.env.key-setup.lock')), false);
});

test('permissions, owner and symlink safeguards stop before checking the database', t => {
  const root = fixture(t, 'OTHER=original\n');
  chmodSync(join(root, '.env'), 0o644);
  assert.throws(() => setupKeys(root, { ...silent, checkDatabase: noCheck }), /chmod 600/);
  chmodSync(join(root, '.env'), 0o600);
  if (process.getuid) {
    const uid = process.getuid();
    const mocked = t.mock.method(process, 'getuid', () => uid + 1);
    assert.throws(() => setupKeys(root, { ...silent, checkDatabase: noCheck }), /belong to you/);
    mocked.mock.restore();
  }
  rmSync(join(root, '.env'));
  writeFileSync(join(root, 'original.env'), 'OTHER=original\n', { mode: 0o600 });
  symlinkSync(join(root, 'original.env'), join(root, '.env'));
  assert.throws(() => setupKeys(root, { ...silent, checkDatabase: noCheck }), /symlink/);
  assert.equal(readFileSync(join(root, 'original.env'), 'utf8'), 'OTHER=original\n');
});

test('changed file is not appended to and concurrent helper cannot generate a second key', t => {
  const root = fixture(t, 'OTHER=original\n');
  assert.throws(() => setupKeys(root, { ...silent, checkDatabase: () => writeFileSync(join(root, '.env'), 'OTHER=edited\n') }), /changed during/);
  assert.equal(read(root), 'OTHER=edited\n');
  assert.equal(setupKeys(root, { ...silent, checkDatabase: () => {
    assert.throws(() => setupKeys(root, { ...silent, checkDatabase: noCheck }), /already running/);
  } }), 'appended');
  assert.equal(read(root).match(/^LOCAL_KEK_B64=/gm).length, 1);
});

test('Docker uses a validated local socket and explicit development Compose file without migrations', () => {
  const calls = [];
  const spawn = (_command, args, options) => {
    calls.push({ args, options });
    return { status: 0, stdout: calls.length === 1 ? 'unix:///local/docker.sock\n'
      : args.includes('config') ? '{"name":"team-from-env","services":{"backend":{"environment":{"API_KEY":"private-value"}}}}'
        : args.includes('check_local_key_setup') ? 'LOCAL_KEY_SETUP_SAFE\n' : '' };
  };
  checkLocalDatabase('/project', 'POSTGRES_PASSWORD=file-password\nDOCKER_CONTEXT=ignored-file-value\n', {
    spawn, env: { POSTGRES_PASSWORD: 'shell-password', DOCKER_CONTEXT: 'local-context', COMPOSE_FILE: 'production.yaml' }, log: () => {},
  });
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[0].args.slice(0, 3), ['context', 'inspect', 'local-context']);
  assert.ok(!calls[1].args.includes('--project-name'));
  for (const call of calls.slice(1)) {
    assert.deepEqual(call.args.slice(0, 5), ['--host', 'unix:///local/docker.sock', 'compose', '--file', 'compose.yaml']);
    assert.equal(call.options.env.COMPOSE_FILE, undefined);
    assert.equal(call.options.env.POSTGRES_PASSWORD, 'shell-password');
    assert.equal(call.options.env.DOCKER_CONTEXT, undefined);
    assert.equal(call.options.stdio, 'pipe');
    assert.ok(!call.args.includes('migrate'));
  }
  for (const call of calls.slice(2)) assert.equal(call.args[call.args.indexOf('--project-name') + 1], 'team-from-env');
  assert.ok(calls[4].args.includes('--no-deps'));
  assert.ok(calls[4].args.includes('check_local_key_setup'));
});

test('remote Docker and failed safety check never expose subprocess diagnostics', () => {
  let calls = 0;
  assert.throws(() => checkLocalDatabase('/project', '', { ...silent, spawn: () => {
    calls += 1;
    return { status: 0, stdout: 'tcp://remote.example.test:2376' };
  } }), /remote Docker/);
  assert.equal(calls, 1);
  calls = 0;
  assert.throws(() => checkLocalDatabase('/project', '', { ...silent, spawn: (_command, args) => {
    calls += 1;
    return { status: args.includes('check_local_key_setup') ? 1 : 0,
      stdout: calls === 1 ? 'unix:///local/docker.sock' : args.includes('config') ? '{"name":"cp317"}' : '', stderr: 'private-password-and-key' };
  } }), error => /restore the original key/.test(error.message) && !/private-password/.test(error.message));
  assert.equal(calls, 5);
});

test('unresolvable Compose project and oversized environment refuse without changing the file', t => {
  const root = fixture(t, 'COMPOSE_PROJECT_NAME=team-local\nOTHER=unchanged\n');
  const original = read(root);
  assert.throws(() => setupKeys(root, { ...silent, spawn: (_command, args) => ({
    status: args.includes('config') ? 1 : 0, stdout: 'unix:///local/docker.sock', stderr: 'secret-value',
  }) }), error => /resolve the local Compose project/.test(error.message) && !error.message.includes('secret-value'));
  assert.equal(read(root), original);
  writeFileSync(join(root, '.env'), 'X'.repeat(65537));
  assert.throws(() => setupKeys(root, { ...silent, checkDatabase: noCheck }), /too large/);
  assert.equal(read(root).length, 65537);
});
