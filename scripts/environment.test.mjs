import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkFreshEnvironment, ensureLocalEnvironment, localDockerOptions, resolveLocalComposeProject } from './environment.mjs';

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

test('fresh startup requires a successful volume inventory and refuses the project database by name', t => {
  const root = mkdtempSync(join(tmpdir(), 'cp317-env-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const docker = { prefix: ['--host', 'unix:///local/docker.sock'], env: {}, project: 'team-local' };
  for (const result of [{ status: 1, stderr: 'private-value' }, { status: 0, stdout: 'other_volume\nteam-local_postgres_data\n' }]) {
    assert.throws(() => checkFreshEnvironment(root, { docker, spawn: () => result }), error => !error.message.includes('private-value'));
    assert.equal(existsSync(join(root, '.env')), false);
  }
  checkFreshEnvironment(root, { docker, spawn: () => ({ status: 0, stdout: 'other_volume\n' }) });
  assert.equal(existsSync(join(root, '.env')), false);
  writeFileSync(join(root, '.env'), 'KEEP=existing\n');
  checkFreshEnvironment(root, { docker, spawn: () => assert.fail('Existing environment must not be changed or rechecked.') });
});

test('local Docker selection pins the socket and explicit project instead of remote Compose overrides', () => {
  const options = localDockerOptions('/project', { env: {
    DOCKER_HOST: 'unix:///local/docker.sock', COMPOSE_PROJECT_NAME: 'team-local', COMPOSE_FILE: 'production.yaml',
  }, spawn: () => assert.fail('Explicit local socket needs no context lookup.') });
  assert.deepEqual(options.prefix, ['--host', 'unix:///local/docker.sock']);
  assert.equal(options.project, 'team-local');
  assert.equal(options.env.COMPOSE_FILE, undefined);
  assert.equal(options.env.DOCKER_HOST, undefined);
  assert.throws(() => localDockerOptions('/project', { env: { DOCKER_HOST: 'tcp://remote:2376' } }), /remote Docker/);
});

test('Compose determines the existing env-file project unless the shell explicitly overrides it', () => {
  const docker = { prefix: ['--host', 'unix:///local/docker.sock'], env: {}, project: 'cp317' };
  const calls = [];
  const spawn = (_command, args) => {
    calls.push(args);
    return { status: 0, stdout: JSON.stringify({ name: args.includes('--project-name') ? 'shell-project' : 'env-file-project',
      services: { backend: { environment: { LOCAL_KEK_B64: 'private-secret' } } } }) };
  };
  assert.equal(resolveLocalComposeProject('/project', docker, { spawn, env: {} }), 'env-file-project');
  assert.ok(!calls[0].includes('--project-name'));
  assert.equal(resolveLocalComposeProject('/project', docker, { spawn, env: { COMPOSE_PROJECT_NAME: 'shell-project' } }), 'shell-project');
  assert.equal(calls[1][calls[1].indexOf('--project-name') + 1], 'shell-project');
  assert.throws(() => resolveLocalComposeProject('/project', docker, { env: {}, spawn: () => ({ status: 0, stdout: 'private-secret' }) }),
    error => !error.message.includes('private-secret'));
});
