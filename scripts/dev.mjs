import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureLocalEnvironment } from './environment.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const docker = spawnSync('docker', ['info'], { stdio: 'ignore', cwd: root });
if (docker.status !== 0) {
  console.error('Start Docker Desktop (or Docker Engine with Compose v2), then run npm run dev again.');
  process.exit(1);
}

if (ensureLocalEnvironment(root)) console.log('Created local .env with a random Django secret.');
console.log('Starting CP317. Default app address: http://localhost:5173. Ctrl+C stops the services.');
const result = spawnSync('docker', ['compose', 'up', '--build', '--renew-anon-volumes'], {
  cwd: root,
  stdio: 'inherit',
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? (result.signal === 'SIGINT' ? 0 : 1));
