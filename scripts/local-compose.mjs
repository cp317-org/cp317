import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkFreshEnvironment, ensureLocalEnvironment, LocalEnvironmentError, localDockerOptions,
  requireLocalEnvironment, resolveLocalComposeProject,
} from './environment.mjs';

const commands = {
  start: ['up', '--build', '--renew-anon-volumes'],
  down: ['down'],
  test: ['run', '--rm', 'backend', 'python', 'manage.py', 'test'],
};

export function runLocalCommand(action, {
  root = fileURLToPath(new URL('../', import.meta.url)), args = [], spawn = spawnSync,
  env = process.env, log = console.log, errorLog = console.error,
} = {}) {
  try {
    if (!Object.hasOwn(commands, action)) throw new LocalEnvironmentError('Use a local start, down, or test command.');
    if (action !== 'test' && args.length) throw new LocalEnvironmentError('Only backend tests accept extra arguments; local start and stop use the configured project.');
    if (action !== 'start') requireLocalEnvironment(root);
    const docker = localDockerOptions(root, { spawn, env });
    if (action === 'start') {
      const info = spawn('docker', [...docker.prefix, 'info'], { stdio: 'ignore', cwd: root, env: docker.env });
      if (info.error || info.status !== 0) throw new LocalEnvironmentError('Start Docker Desktop (or Docker Engine with Compose v2), then run npm run dev again.');
      checkFreshEnvironment(root, { spawn, env, docker });
      if (ensureLocalEnvironment(root)) log('Created private local .env with unique Django and encryption keys.');
    }
    requireLocalEnvironment(root);
    const project = resolveLocalComposeProject(root, docker, { spawn, env });
    const compose = [...docker.prefix, 'compose', '--file', 'compose.yaml', '--env-file', '.env',
      '--project-directory', root, '--project-name', project];
    if (action === 'start') log('Starting CP317. Default app address: http://localhost:5173. Ctrl+C stops the services.');
    const result = spawn('docker', [...compose, ...commands[action], ...args], {
      cwd: root, env: docker.env, stdio: 'inherit',
    });
    if (result.error) errorLog('Could not run local Docker Compose.');
    return result.status ?? (action === 'start' && result.signal === 'SIGINT' ? 0 : 1);
  } catch (error) {
    errorLog(error instanceof LocalEnvironmentError ? error.message : 'Cannot run the local command. Review .env and restore the original configuration if needed.');
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runLocalCommand(process.argv[2], { args: process.argv.slice(3) });
}
