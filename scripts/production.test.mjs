import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('deployment stops before migrations when the database backup precheck fails', () => {
  const root = mkdtempSync(join(tmpdir(), 'cp317-production-'));
  try {
    const log = join(root, 'docker.log');
    const envFile = join(root, 'production.env');
    writeFileSync(envFile, '');
    writeFileSync(join(root, 'docker'), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$CP317_TEST_DOCKER_LOG"
case "$*" in
  *psql*) cat > /dev/null; exit 17 ;;
esac
`, { mode: 0o755 });
    const result = spawnSync('bash', [fileURLToPath(new URL('./production.sh', import.meta.url)), 'deploy'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${root}${delimiter}${process.env.PATH}`,
        CP317_ENV_FILE: envFile,
        CP317_RELEASE: 'test',
        CP317_TEST_DOCKER_LOG: log,
      },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 17, result.stderr);
    const calls = readFileSync(log, 'utf8');
    assert.match(calls, /psql/);
    assert.doesNotMatch(calls, /manage\.py migrate/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
