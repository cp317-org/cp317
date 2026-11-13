import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkFreshEnvironment, ensureLocalEnvironment, LocalEnvironmentError, localDockerOptions, resolveLocalComposeProject } from './environment.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
try {
  const docker = localDockerOptions(root);
  const info = spawnSync('docker', [...docker.prefix, 'info'], { stdio: 'ignore', cwd: root, env: docker.env });
  if (info.status !== 0) throw new LocalEnvironmentError('Start Docker Desktop (or Docker Engine with Compose v2), then run npm run dev again.');
  checkFreshEnvironment(root, { docker });
  if (ensureLocalEnvironment(root)) console.log('Created private local .env with unique Django and encryption keys.');
  const project = resolveLocalComposeProject(root, docker);
  console.log('Starting CP317. Default app address: http://localhost:5173. Ctrl+C stops the services.');
  const result = spawnSync('docker', [...docker.prefix, 'compose', '--file', 'compose.yaml', '--env-file', '.env',
    '--project-directory', root, '--project-name', project, 'up', '--build', '--renew-anon-volumes'], {
    cwd: root, env: docker.env, stdio: 'inherit',
  });
  if (result.error) console.error('Could not start local Docker Compose.');
  process.exitCode = result.status ?? (result.signal === 'SIGINT' ? 0 : 1);
} catch (error) {
  console.error(error instanceof LocalEnvironmentError ? error.message : 'Cannot prepare the local environment. Review .env and restore the original configuration if needed.');
  process.exitCode = 1;
}
