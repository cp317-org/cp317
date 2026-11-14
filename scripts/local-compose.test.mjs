import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runLocalCommand } from './local-compose.mjs';

function fixture(t, { configured = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cp317-local-command-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, '.env.example'), 'DJANGO_SECRET_KEY=GENERATE_LOCAL_SECRET\nLOCAL_KEK_B64=GENERATE_LOCAL_KEK\n');
  if (configured) writeFileSync(join(root, '.env'), 'COMPOSE_PROJECT_NAME=env-file-project\nCOMPOSE_FILE=production.yaml\nKEEP=original\n');
  return root;
}

function dockerStub({ endpoint = 'unix:///local/docker.sock', result = { status: 0 }, configResult } = {}) {
  const calls = [];
  return {
    calls,
    spawn(command, args, options) {
      assert.equal(command, 'docker');
      calls.push({ args, options });
      if (args[0] === 'context') return { status: 0, stdout: `${endpoint}\n` };
      if (args.includes('info') || args.includes('volume')) return { status: 0, stdout: '' };
      if (args.includes('config')) return configResult ?? { status: 0, stdout: JSON.stringify({
        name: args.includes('--project-name') ? args[args.indexOf('--project-name') + 1] : 'env-file-project',
      }) };
      return result;
    },
  };
}

test('start, stop and backend tests share the same pinned local project despite Compose overrides', t => {
  const root = fixture(t);
  const original = readFileSync(join(root, '.env'), 'utf8');
  const env = {
    DOCKER_CONTEXT: 'desktop-local', DOCKER_HOST: 'ssh://remote-host', COMPOSE_FILE: 'production.yaml',
    COMPOSE_PROFILES: 'production', COMPOSE_ENV_FILES: 'production.env', COMPOSE_DISABLE_ENV_FILE: '1',
  };
  for (const action of ['start', 'down', 'test']) {
    const stub = dockerStub();
    assert.equal(runLocalCommand(action, { root, env, spawn: stub.spawn, log() {}, errorLog: assert.fail }), 0);
    assert.deepEqual(stub.calls[0].args, ['context', 'inspect', 'desktop-local', '--format', '{{.Endpoints.docker.Host}}']);
    const actual = stub.calls.at(-1);
    assert.deepEqual(actual.args.slice(0, 11), ['--host', 'unix:///local/docker.sock', 'compose', '--file', 'compose.yaml',
      '--env-file', '.env', '--project-directory', root, '--project-name', 'env-file-project']);
    assert.deepEqual(actual.args.slice(11), {
      start: ['up', '--build', '--renew-anon-volumes'], down: ['down'],
      test: ['run', '--rm', 'backend', 'python', 'manage.py', 'test'],
    }[action]);
    assert.equal(actual.options.cwd, root);
    assert.equal(actual.options.stdio, 'inherit');
    for (const name of Object.keys(env)) assert.equal(actual.options.env[name], undefined);
    assert.equal(readFileSync(join(root, '.env'), 'utf8'), original);
  }
});

test('explicit shell project wins consistently and backend test arguments pass through', t => {
  const root = fixture(t);
  for (const action of ['start', 'down', 'test']) {
    const stub = dockerStub();
    assert.equal(runLocalCommand(action, {
      root, env: { DOCKER_HOST: 'unix:///local/docker.sock', COMPOSE_PROJECT_NAME: 'shell-project' },
      args: action === 'test' ? ['core.test_study', '--keepdb'] : [], spawn: stub.spawn, log() {}, errorLog: assert.fail,
    }), 0);
    for (const { args, options } of stub.calls.filter(call => call.args.includes('compose'))) {
      assert.equal(args[args.indexOf('--project-name') + 1], 'shell-project');
      assert.equal(options.env.COMPOSE_PROJECT_NAME, undefined);
    }
    if (action === 'test') assert.deepEqual(stub.calls.at(-1).args.slice(-2), ['core.test_study', '--keepdb']);
  }
});

test('remote contexts and endpoints are refused before any Compose operation or file change', t => {
  const root = fixture(t);
  const original = readFileSync(join(root, '.env'), 'utf8');
  for (const action of ['start', 'down', 'test']) {
    for (const env of [{ DOCKER_HOST: 'tcp://remote:2376' }, { DOCKER_CONTEXT: 'production' }]) {
      const stub = dockerStub({ endpoint: 'ssh://remote-host' });
      const errors = [];
      assert.equal(runLocalCommand(action, { root, env, spawn: stub.spawn, log() {}, errorLog: message => errors.push(message) }), 1);
      assert.match(errors.join(' '), /remote Docker contexts are refused/);
      assert.ok(stub.calls.every(call => call.args[0] === 'context'));
      assert.equal(readFileSync(join(root, '.env'), 'utf8'), original);
    }
  }
});

test('stop and test require existing regular configuration and never generate secrets', t => {
  const root = fixture(t, { configured: false });
  for (const action of ['down', 'test']) {
    const errors = [];
    assert.equal(runLocalCommand(action, { root, env: {}, spawn: () => assert.fail('No Docker call without .env.'),
      errorLog: message => errors.push(message) }), 1);
    assert.match(errors.join(' '), /stop and test commands never create it/);
    assert.equal(existsSync(join(root, '.env')), false);
  }
  symlinkSync('.env.example', join(root, '.env'));
  assert.equal(runLocalCommand('down', { root, env: {}, spawn: () => assert.fail('No Docker call with symlink .env.'), errorLog() {} }), 1);
});

test('local start and stop do not accept extra flags that could retarget Compose', t => {
  const root = fixture(t);
  for (const action of ['start', 'down']) {
    assert.equal(runLocalCommand(action, { root, args: ['--project-name', 'different-project'],
      spawn: () => assert.fail('Extra targeting flags must be rejected before Docker runs.'), errorLog() {} }), 1);
  }
});

test('only startup bootstraps a new environment after inspecting local volumes', t => {
  const root = fixture(t, { configured: false });
  const stub = dockerStub();
  const env = { DOCKER_HOST: 'unix:///local/docker.sock' };
  assert.equal(runLocalCommand('start', { root, env, spawn: stub.spawn, log() {}, errorLog: assert.fail }), 0);
  assert.ok(stub.calls.some(call => call.args.includes('volume')));
  const generated = readFileSync(join(root, '.env'), 'utf8');
  assert.match(generated, /^DJANGO_SECRET_KEY=[a-f0-9]{64}\nLOCAL_KEK_B64=[A-Za-z0-9_-]{43}=\n$/);
  for (const action of ['down', 'test']) {
    const later = dockerStub();
    assert.equal(runLocalCommand(action, { root, env, spawn: later.spawn, log() {}, errorLog: assert.fail }), 0);
    assert.ok(!later.calls.some(call => call.args.includes('volume')));
    assert.equal(readFileSync(join(root, '.env'), 'utf8'), generated);
  }
});

test('Compose failures propagate without disclosing captured configuration or process errors', t => {
  const root = fixture(t);
  const env = { DOCKER_HOST: 'unix:///local/docker.sock' };
  const errors = [];
  for (const action of ['start', 'down', 'test']) {
    const failed = dockerStub({ result: { status: 37 } });
    assert.equal(runLocalCommand(action, { root, env, spawn: failed.spawn, log() {}, errorLog() {} }), 37);
  }
  for (const stub of [
    dockerStub({ result: { status: null, error: new Error('private-process-detail') } }),
    dockerStub({ configResult: { status: 1, stdout: 'private-key-value', stderr: 'private-key-value' } }),
  ]) {
    assert.equal(runLocalCommand('test', { root, env, spawn: stub.spawn, errorLog: message => errors.push(message) }), 1);
  }
  assert.doesNotMatch(errors.join(' '), /private-process-detail|private-key-value/);
  const interrupted = dockerStub({ result: { status: null, signal: 'SIGINT' } });
  assert.equal(runLocalCommand('start', { root, env, spawn: interrupted.spawn, log() {}, errorLog: assert.fail }), 0);
});
