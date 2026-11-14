import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export class LocalEnvironmentError extends Error {}

export function requireLocalEnvironment(root) {
  try {
    if (!lstatSync(join(root, '.env')).isFile()) throw new Error();
  } catch {
    throw new LocalEnvironmentError('A regular local .env is required. Restore its original configuration or use npm run dev for a fresh setup; stop and test commands never create it.');
  }
}

export function localDockerOptions(root, { spawn = spawnSync, env = process.env } = {}) {
  const project = env.COMPOSE_PROJECT_NAME || 'cp317';
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(project)) throw new LocalEnvironmentError('Use a valid local COMPOSE_PROJECT_NAME. No configuration changed.');
  let endpoint = env.DOCKER_HOST;
  if (env.DOCKER_CONTEXT || !endpoint) {
    const result = spawn('docker', ['context', 'inspect', ...(env.DOCKER_CONTEXT ? [env.DOCKER_CONTEXT] : []), '--format', '{{.Endpoints.docker.Host}}'],
      { cwd: root, env, encoding: 'utf8', stdio: 'pipe', timeout: 10000 });
    if (result.error || result.status !== 0) throw new LocalEnvironmentError('Cannot inspect Docker. Start local Docker Desktop/Engine and retry. No configuration changed.');
    endpoint = result.stdout?.trim();
  }
  if (!endpoint?.startsWith('unix://') && !endpoint?.startsWith('npipe://')) {
    throw new LocalEnvironmentError('Local development requires a local Docker socket; remote Docker contexts are refused. No configuration changed.');
  }
  const childEnv = { ...env };
  for (const key of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'COMPOSE_FILE', 'COMPOSE_PROJECT_NAME', 'COMPOSE_PROFILES', 'COMPOSE_ENV_FILES', 'COMPOSE_DISABLE_ENV_FILE']) delete childEnv[key];
  return { prefix: ['--host', endpoint], env: childEnv, project };
}

export function checkFreshEnvironment(root, { spawn = spawnSync, env = process.env, docker } = {}) {
  try { lstatSync(join(root, '.env')); return; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  docker ??= localDockerOptions(root, { spawn, env });
  const result = spawn('docker', [...docker.prefix, 'volume', 'ls', '--format', '{{.Name}}'],
    { cwd: root, env: docker.env, encoding: 'utf8', stdio: 'pipe', timeout: 10000 });
  if (result.error || result.status !== 0) {
    throw new LocalEnvironmentError('Cannot inspect existing local database volumes. No .env or key was created; start Docker and retry.');
  }
  if ((result.stdout ?? '').split(/\r?\n/).includes(`${docker.project}_postgres_data`)) {
    throw new LocalEnvironmentError('The local database volume exists but .env is missing. Restore its original .env and encryption key before starting; no new key was generated.');
  }
}

export function resolveLocalComposeProject(root, docker, { spawn = spawnSync, env = process.env } = {}) {
  const args = [...docker.prefix, 'compose', '--file', 'compose.yaml', '--env-file', '.env', '--project-directory', root,
    ...(env.COMPOSE_PROJECT_NAME ? ['--project-name', env.COMPOSE_PROJECT_NAME] : []), 'config', '--format', 'json'];
  const result = spawn('docker', args, { cwd: root, env: docker.env, encoding: 'utf8', stdio: 'pipe', timeout: 10000, maxBuffer: 8 * 1024 * 1024 });
  let project;
  try { if (!result.error && result.status === 0) project = JSON.parse(result.stdout).name; }
  catch { /* Compose output may contain secrets; never include it in diagnostics. */ }
  if (typeof project !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(project)) {
    throw new LocalEnvironmentError('Cannot resolve the local Compose project. Review .env and compose.yaml; no configuration was changed and no values were printed.');
  }
  return project;
}

// Never overwrite a teammate's existing configuration or API credentials.
export function ensureLocalEnvironment(root) {
  const template = readFileSync(join(root, '.env.example'), 'utf8');
  const contents = template
    .replace('GENERATE_LOCAL_SECRET', randomBytes(32).toString('hex'))
    .replace('GENERATE_LOCAL_KEK', randomBytes(32).toString('base64url') + '=');
  try {
    writeFileSync(join(root, '.env'), contents, { flag: 'wx', mode: 0o600 });
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}
