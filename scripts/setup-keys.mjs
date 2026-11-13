import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, unlinkSync, writeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFreshEnvironment, ensureLocalEnvironment, LocalEnvironmentError, localDockerOptions, resolveLocalComposeProject } from './environment.mjs';

class SetupError extends LocalEnvironmentError {}
const assignedKey = /^\s*(?:export\s+)?LOCAL_KEK_B64(?:_FILE)?(?:\s*=|\s*(?:#.*)?$)/m;
const alreadyConfigured = 'Key configuration already exists. Nothing changed. Review it manually; restore the original key if needed, rather than generating a replacement.';

function requireSafe(condition, message) {
  if (!condition) throw new SetupError(message);
}

function readPrivateEnvironment(path, writable = false) {
  const flags = (writable ? constants.O_RDWR | constants.O_APPEND : constants.O_RDONLY) | (constants.O_NOFOLLOW ?? 0);
  let fd;
  try {
    const before = lstatSync(path);
    requireSafe(before.isFile() && !before.isSymbolicLink(), '.env must be a regular file, not a symlink. Nothing changed.');
    fd = openSync(path, flags);
    const info = fstatSync(fd);
    requireSafe(info.dev === before.dev && info.ino === before.ino, '.env changed while opening it. Nothing changed; review it and retry.');
    if (process.getuid) {
      requireSafe(info.uid === process.getuid() && (info.mode & 0o077) === 0,
        '.env must belong to you and have no group/other access. Run chmod 600 .env, then retry. Nothing changed.');
    }
    requireSafe(info.size <= 65536, '.env is too large for this setup helper. Review it manually. Nothing changed.');
    const buffer = Buffer.alloc(65537);
    let length = 0;
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length, null);
      if (!count) break;
      length += count;
    }
    requireSafe(length <= 65536, '.env grew beyond the setup size limit. Nothing changed.');
    const bytes = buffer.subarray(0, length);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { fd, info, bytes, text };
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    if (error instanceof SetupError) throw error;
    throw new SetupError('Cannot safely read .env. Check its ownership, permissions and UTF-8 format. Nothing changed.');
  }
}

function checkedProcess(spawn, args, root, env, failure, timeout = 120000) {
  const result = spawn('docker', args, { cwd: root, env, encoding: 'utf8', stdio: 'pipe', timeout, maxBuffer: 8 * 1024 * 1024 });
  requireSafe(!result.error && result.status === 0, failure);
  return result.stdout?.trim() ?? '';
}

export function checkLocalDatabase(root, contents, { spawn = spawnSync, env = process.env, log = console.log } = {}) {
  const docker = localDockerOptions(root, { spawn, env });
  const childEnv = { ...docker.env };
  // Explicit file/project arguments isolate this from production Compose settings.
  const project = resolveLocalComposeProject(root, docker, { spawn, env });
  const compose = [...docker.prefix, 'compose', '--file', 'compose.yaml', '--env-file', '.env', '--project-directory', root, '--project-name', project];
  log('Starting the local database for a read-only safety check…');
  checkedProcess(spawn, [...compose, 'up', '-d', '--wait', '--wait-timeout', '60', 'db'], root, childEnv,
    'The local database could not start. No key was generated and .env is unchanged.');
  log('Building the local backend check (no migrations or application server)…');
  checkedProcess(spawn, [...compose, 'build', 'backend'], root, childEnv,
    'The backend check image could not build. No key was generated and .env is unchanged.', 600000);
  const result = checkedProcess(spawn, [...compose, 'run', '--rm', '--no-deps', '-T', 'backend', 'python', 'manage.py', 'check_local_key_setup'], root, childEnv,
    'Database safety check refused or failed. .env is unchanged. Confirm local DEBUG=true/POSTGRES_HOST=db and database availability. If encrypted keys already exist, restore the original key; never generate a replacement.');
  requireSafe(result === 'LOCAL_KEY_SETUP_SAFE', 'The database safety check returned an unexpected result. Nothing changed; review the local configuration.');
}

export function setupKeys(root, { checkDatabase = checkLocalDatabase, spawn = spawnSync, env = process.env, log = console.log } = {}) {
  root = resolve(root);
  if (Object.hasOwn(env, 'LOCAL_KEK_B64') || Object.hasOwn(env, 'LOCAL_KEK_B64_FILE')) {
    log(alreadyConfigured);
    return 'configured';
  }
  const lockPath = join(root, '.env.key-setup.lock');
  let lock;
  try {
    lock = openSync(lockPath, 'wx', 0o600);
  } catch {
    throw new SetupError('Key setup is already running or its lock remains. No files changed. After confirming no setup process is running, remove .env.key-setup.lock and retry.');
  }
  const lockInfo = fstatSync(lock);
  try {
    writeSync(lock, `${process.pid}\n`);
    const path = join(root, '.env');
    try { lstatSync(path); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      checkFreshEnvironment(root, { spawn, env });
      if (ensureLocalEnvironment(root)) {
        log('Created private local .env with a new encryption key. Keep this file private and stable; its values were not printed.');
        return 'created';
      }
    }
    const initial = readPrivateEnvironment(path);
    closeSync(initial.fd);
    if (assignedKey.test(initial.text)) {
      log(alreadyConfigured);
      return 'configured';
    }
    checkDatabase(root, initial.text, { spawn, env, log });
    const current = readPrivateEnvironment(path, true);
    try {
      requireSafe(current.info.dev === initial.info.dev && current.info.ino === initial.info.ino
        && current.info.mtimeMs === initial.info.mtimeMs && current.info.ctimeMs === initial.info.ctimeMs
        && current.bytes.equals(initial.bytes) && !assignedKey.test(current.text),
      '.env changed during the database check. No key was generated; review the file and retry.');
      const newline = current.text.includes('\r\n') ? '\r\n' : '\n';
      const separator = current.text.length && !current.text.endsWith('\n') ? newline : '';
      const addition = Buffer.from(`${separator}LOCAL_KEK_B64=${randomBytes(32).toString('base64url')}=${newline}`);
      const written = writeSync(current.fd, addition);
      requireSafe(written === addition.length, 'The key write did not complete. Review .env manually; do not generate another key.');
      fsyncSync(current.fd);
    } finally { closeSync(current.fd); }
    log('Added one private encryption key to .env. Existing settings were preserved; no key value was printed.');
    log('The local database remains running. Run npm run dev to start/recreate the app with this key. Keep the key with your database backups; never rotate it by rerunning setup.');
    return 'appended';
  } finally {
    closeSync(lock);
    try {
      const currentLock = lstatSync(lockPath);
      if (currentLock.dev === lockInfo.dev && currentLock.ino === lockInfo.ino) unlinkSync(lockPath);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { setupKeys(fileURLToPath(new URL('../', import.meta.url))); }
  catch (error) {
    console.error(error instanceof LocalEnvironmentError ? error.message : 'Local key setup failed. Review .env manually before retrying; no secret details were printed.');
    process.exitCode = 1;
  }
}
