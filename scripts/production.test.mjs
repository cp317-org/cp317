import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const productionScript = fileURLToPath(new URL('./production.sh', import.meta.url));
const dump = `COPY public.auth_user (id, username) FROM stdin;
1\tstudent
\\.
COPY public.core_note (id, content) FROM stdin;
1\tfirst line\\nsecond line
\\.
COPY public.core_quiz (id, note_id) FROM stdin;
1\t1
\\.
COPY public.forums_group (id, name) FROM stdin;
1\tCP317
\\.
COPY public.forums_forum (id, group_id, content) FROM stdin;
1\t1\tQuestion
2\t1\tAnother question
\\.
COPY public.resources_resource (id, name) FROM stdin;
\\.
COPY public.cp317_cache (cache_key, value) FROM stdin;
COPY user-controlled text\tcached value
\\.
SELECT pg_catalog.setval('public.auth_user_id_seq', 1, true);
`;

function withFakeDocker(run) {
  const root = mkdtempSync(join(tmpdir(), 'cp317-backup-'));
  try {
    const log = join(root, 'docker.log');
    const envFile = join(root, 'production.env');
    const backupDir = join(root, 'backups');
    writeFileSync(envFile, '', { mode: 0o600 });
    writeFileSync(join(root, 'docker'), `#!/usr/bin/env node
const fs = require('node:fs');
const command = process.argv.slice(2).join(' ');
fs.appendFileSync(process.env.CP317_TEST_DOCKER_LOG, command + '\\n');
if (command.includes('manage.py check_release') && process.env.CP317_TEST_FAIL_PREFLIGHT) process.exit(23);
if (command.includes('manage.py check_key_storage') && process.env.CP317_TEST_FAIL_KEY_CHECK) process.exit(24);
if (command.includes('pg_dump')) {
  if (command.includes('--format=custom')) {
    process.stdout.write(process.env.CP317_TEST_DUMP);
    if (process.env.CP317_TEST_FAIL_BACKUP) process.exit(21);
  } else {
    process.stdout.write(process.env.CP317_TEST_RESTORED || process.env.CP317_TEST_DUMP);
  }
} else if (command.includes('pg_restore')) {
  const input = fs.readFileSync(0, 'utf8');
  if (command.includes('--file=-')) process.stdout.write(input);
  else if (process.env.CP317_TEST_FAIL_RESTORE) process.exit(22);
} else if (command.includes('psql')) {
  fs.readFileSync(0);
  process.stdout.write(process.env.CP317_TEST_PSQL_OUTPUT || '');
}
`, { mode: 0o755 });
    const invoke = (args, overrides = {}) => spawnSync('bash', [productionScript, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${root}${delimiter}${process.env.PATH}`,
        CP317_ENV_FILE: envFile,
        CP317_RELEASE: 'test',
        CP317_KEK_FILE: '',
        CP317_AWS_IDENTITY_DIR: '',
        CP317_BEDROCK_IDENTITY_DIR: '',
        CP317_BACKUP_DIR: backupDir,
        CP317_TEST_DOCKER_LOG: log,
        CP317_TEST_DUMP: dump,
        ...overrides,
      },
    });
    run({ root, log, backupDir, invoke });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function workloadIdentity(root) {
  const identity = join(root, 'workload-identity');
  mkdirSync(identity, { mode: 0o700 });
  for (const name of ['certificate.pem', 'private-key.pem']) {
    writeFileSync(join(identity, name), 'private-workload-fixture', { mode: 0o400 });
  }
  return identity;
}

test('backups become complete files with private permissions only after success', () => {
  withFakeDocker(({ backupDir, invoke }) => {
    mkdirSync(backupDir, { mode: 0o755 });
    const result = invoke(['backup']);
    assert.equal(result.status, 0, result.stderr);
    const backup = result.stdout.trim();
    assert.equal(readFileSync(backup, 'utf8'), dump);
    assert.equal(statSync(backup).mode & 0o777, 0o600);
    assert.equal(statSync(backupDir).mode & 0o777, 0o700);
    assert.equal(readdirSync(backupDir).length, 1);
  });
});

test('invalid production configuration stops deployment before database changes', () => {
  withFakeDocker(({ log, invoke }) => {
    const result = invoke(['deploy'], { CP317_TEST_FAIL_PREFLIGHT: '1' });
    assert.equal(result.status, 23);
    const calls = readFileSync(log, 'utf8');
    assert.match(calls, /manage.py check_release/);
    assert.doesNotMatch(calls, /up -d|manage.py migrate|pg_dump/);
  });
});

test('private key files select the runtime secret overlay without exposing values', () => {
  withFakeDocker(({ root, log, invoke }) => {
    const key = join(root, 'key');
    writeFileSync(key, 'private-fixture-key', { mode: 0o400 });
    const result = invoke(['preflight'], { CP317_KEK_FILE: key });
    assert.equal(result.status, 0, result.stderr);
    const calls = readFileSync(log, 'utf8');
    assert.match(calls, /-f .*compose\.secrets\.yaml.*manage.py check_release/);
    assert.doesNotMatch(calls + result.stdout + result.stderr, /private-fixture-key/);
  });
});

test('unsafe key file paths fail before Docker or database operations', () => {
  withFakeDocker(({ root, invoke }) => {
    const publicKey = join(root, 'public-key');
    writeFileSync(publicKey, 'private-fixture-key', { mode: 0o644 });
    chmodSync(publicKey, 0o644);
    const linkedKey = join(root, 'linked-key');
    symlinkSync(publicKey, linkedKey);
    for (const key of ['relative-key', join(root, 'missing'), root, publicKey, linkedKey]) {
      const result = invoke(['deploy'], { CP317_KEK_FILE: key });
      assert.notEqual(result.status, 0);
      assert.doesNotMatch(result.stdout + result.stderr, /private-fixture-key/);
    }
    assert.equal(readdirSync(root).includes('docker.log'), false);
  });
});

test('a key incompatible with stored records stops before migrations and release', () => {
  withFakeDocker(({ log, invoke }) => {
    const result = invoke(['deploy'], { CP317_TEST_FAIL_KEY_CHECK: '1' });
    assert.equal(result.status, 24, result.stderr);
    const calls = readFileSync(log, 'utf8');
    assert.match(calls, /manage.py check_key_storage/);
    assert.doesNotMatch(calls, /manage.py migrate|pg_dump|psql|wait-timeout 180/);
  });
});

test('backend recreation keeps both credential overlays throughout validation and restart', () => {
  for (const fileDelivery of [false, true]) {
    for (const workloadDelivery of [false, true]) {
      withFakeDocker(({ root, log, invoke }) => {
        const key = join(root, 'key');
        writeFileSync(key, 'private-fixture-key', { mode: 0o400 });
        const identity = workloadIdentity(root);
        const result = invoke(['restart-backend', '--require-ai'], {
          CP317_KEK_FILE: fileDelivery ? key : '',
          CP317_AWS_IDENTITY_DIR: workloadDelivery ? identity : '',
        });
        assert.equal(result.status, 0, result.stderr);
        const calls = readFileSync(log, 'utf8').trim().split('\n');
        assert.equal(calls.length, 4);
        assert.match(calls[0], /build backend$/);
        assert.match(calls[1], /run --rm --no-deps backend python manage.py check_release --require-ai$/);
        assert.match(calls[2], /run --rm --no-deps backend python manage.py check_key_storage$/);
        assert.match(calls[3], /up -d --no-deps --force-recreate --wait --wait-timeout 180 backend$/);
        for (const call of calls) {
          assert.equal(call.includes('compose.secrets.yaml'), fileDelivery);
          assert.equal(call.includes('compose.aws.yaml'), workloadDelivery);
        }
        assert.doesNotMatch(calls.join('\n') + result.stdout + result.stderr, /private-fixture-key|private-workload-fixture|manage.py migrate|pg_dump|\bdown\b/);
      });
    }
  }
});

test('all production commands retain the encryption and workload identity overlays', () => {
  for (const command of ['preflight', 'deploy', 'backup', 'restore-check', 'status']) {
    withFakeDocker(({ root, log, invoke }) => {
      const key = join(root, 'key');
      writeFileSync(key, 'private-fixture-key', { mode: 0o400 });
      const backup = join(root, 'fixture.dump');
      writeFileSync(backup, dump);
      const result = invoke(command === 'restore-check' ? [command, backup] : [command], {
        CP317_KEK_FILE: key,
        CP317_AWS_IDENTITY_DIR: workloadIdentity(root),
      });
      assert.equal(result.status, 0, result.stderr);
      const calls = readFileSync(log, 'utf8');
      // Fake Docker logs multiline shell arguments; each invocation starts here.
      const invocations = calls.split('\n').filter(line => line.startsWith('compose '));
      assert.ok(invocations.length > 0);
      for (const call of invocations) {
        assert.match(call, /-f .*compose\.secrets\.yaml -f .*compose\.aws\.yaml/);
      }
      assert.doesNotMatch(calls + result.stdout + result.stderr, /private-fixture-key|private-workload-fixture/);
    });
  }
});

test('Bedrock-only deployment retains its overlay for preflight, recreation and scheduled backups', () => {
  withFakeDocker(({ root, log, invoke }) => {
    const identity = workloadIdentity(root);
    const conflict = invoke(['restart-backend'], { CP317_AWS_IDENTITY_DIR: identity, CP317_BEDROCK_IDENTITY_DIR: identity });
    assert.equal(conflict.status, 2);
    assert.equal(readdirSync(root).includes('docker.log'), false);
    for (const command of ['restart-backend', 'backup']) {
      const result = invoke([command], { CP317_BEDROCK_IDENTITY_DIR: identity });
      assert.equal(result.status, 0, result.stderr);
    }
    const calls = readFileSync(log, 'utf8').split('\n').filter(line => line.startsWith('compose '));
    assert.ok(calls.some(call => call.includes('check_release')));
    assert.ok(calls.some(call => call.includes('force-recreate')));
    assert.ok(calls.some(call => call.includes('pg_dump')));
    for (const call of calls) {
      assert.match(call, /compose\.bedrock\.yaml/);
      assert.doesNotMatch(call, /compose\.aws\.yaml/);
    }
    chmodSync(identity, 0o755);
    const failed = invoke(['preflight'], { CP317_BEDROCK_IDENTITY_DIR: identity });
    assert.notEqual(failed.status, 0);
  });
});

test('unsafe workload directories and key files fail before Docker or database operations', () => {
  withFakeDocker(({ root, invoke }) => {
    const identity = workloadIdentity(root);
    const linkedIdentity = join(root, 'linked-identity');
    symlinkSync(identity, linkedIdentity);
    const invalidDirectories = ['relative-identity', join(root, 'missing'), join(identity, 'private-key.pem'), linkedIdentity];
    for (const directory of invalidDirectories) {
      const result = invoke(['deploy'], { CP317_AWS_IDENTITY_DIR: directory });
      assert.notEqual(result.status, 0);
    }
    chmodSync(identity, 0o755);
    assert.notEqual(invoke(['restart-backend'], { CP317_AWS_IDENTITY_DIR: identity }).status, 0);
    chmodSync(identity, 0o700);
    for (const name of ['certificate.pem', 'private-key.pem']) {
      const file = join(identity, name);
      chmodSync(file, 0o644);
      const result = invoke(['deploy'], { CP317_AWS_IDENTITY_DIR: identity });
      assert.notEqual(result.status, 0);
      assert.doesNotMatch(result.stdout + result.stderr, /private-workload-fixture/);
      chmodSync(file, 0o400);
      rmSync(file);
      assert.notEqual(invoke(['deploy'], { CP317_AWS_IDENTITY_DIR: identity }).status, 0);
      symlinkSync(join(root, 'production.env'), file);
      assert.notEqual(invoke(['deploy'], { CP317_AWS_IDENTITY_DIR: identity }).status, 0);
      rmSync(file);
      writeFileSync(file, 'private-workload-fixture', { mode: 0o400 });
    }
    assert.equal(readdirSync(root).includes('docker.log'), false);
  });
});

test('a failed workload-profile preflight leaves the existing application running', () => {
  withFakeDocker(({ root, log, invoke }) => {
    const result = invoke(['restart-backend'], {
      CP317_AWS_IDENTITY_DIR: workloadIdentity(root),
      AWS_DEFAULT_PROFILE: 'shadow-profile',
      CP317_TEST_FAIL_PREFLIGHT: '1',
    });
    assert.equal(result.status, 23, result.stderr);
    const calls = readFileSync(log, 'utf8');
    assert.match(calls, /manage.py check_release/);
    assert.match(calls, /compose\.aws\.yaml/);
    assert.doesNotMatch(calls, /check_key_storage|up -d|\bdown\b|\bstop\b/);
  });
});

test('restart flags cannot skip validation through the management command help option', () => {
  withFakeDocker(({ root, invoke }) => {
    for (const args of [['--help'], ['--require-ai', '--help'], ['unexpected']]) {
      const result = invoke(['restart-backend', ...args]);
      assert.equal(result.status, 2, result.stderr);
    }
    assert.equal(readdirSync(root).includes('docker.log'), false);
  });
});

test('an incompatible restart key leaves the existing application running', () => {
  withFakeDocker(({ log, invoke }) => {
    const result = invoke(['restart-backend'], { CP317_TEST_FAIL_KEY_CHECK: '1' });
    assert.equal(result.status, 24, result.stderr);
    const calls = readFileSync(log, 'utf8');
    assert.match(calls, /manage.py check_key_storage/);
    assert.doesNotMatch(calls, /up -d|\bdown\b|\bstop\b|manage.py migrate|pg_dump/);
  });
});

test('failed dumps leave no completed or partial backup', () => {
  withFakeDocker(({ backupDir, invoke }) => {
    const result = invoke(['backup'], { CP317_TEST_FAIL_BACKUP: '1' });
    assert.equal(result.status, 21, result.stderr);
    assert.deepEqual(readdirSync(backupDir), []);
    assert.equal(result.stdout, '');
  });
});

test('restore checks all tables and row content, ignores row order, and removes scratch data', () => {
  withFakeDocker(({ root, log, invoke }) => {
    const backup = join(root, 'fixture.dump');
    writeFileSync(backup, dump);
    const reordered = dump.replace('1\t1\tQuestion\n2\t1\tAnother question', '2\t1\tAnother question\n1\t1\tQuestion');
    const result = invoke(['restore-check', backup], { CP317_TEST_RESTORED: reordered });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /all public table contents/);
    assert.match(readFileSync(log, 'utf8'), /dropdb --if-exists/);
  });
});

test('same row counts with changed forum content fail verification and still remove scratch data', () => {
  withFakeDocker(({ root, log, invoke }) => {
    const backup = join(root, 'fixture.dump');
    writeFileSync(backup, dump);
    const result = invoke(['restore-check', backup], {
      CP317_TEST_RESTORED: dump.replace('1\t1\tQuestion', '1\t1\tChanged content'),
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Restore data mismatch/);
    assert.match(readFileSync(log, 'utf8'), /dropdb --if-exists/);
  });
});

test('failed restores remove the scratch database without touching the source database', () => {
  withFakeDocker(({ root, log, invoke }) => {
    const backup = join(root, 'fixture.dump');
    writeFileSync(backup, dump);
    const result = invoke(['restore-check', backup], { CP317_TEST_FAIL_RESTORE: '1' });
    assert.equal(result.status, 22, result.stderr);
    const calls = readFileSync(log, 'utf8');
    assert.match(calls, /dropdb --if-exists.*cp317_restorecheck_/s);
    assert.doesNotMatch(calls, /dropdb.*sh cp317(?:\n|$)/);
  });
});

test('database tools reach the configured database through the client service', () => {
  withFakeDocker(({ root, log, invoke }) => {
    const backup = join(root, 'fixture.dump');
    writeFileSync(backup, dump);
    assert.equal(invoke(['backup']).status, 0);
    assert.equal(invoke(['restore-check', backup]).status, 0);
    const calls = readFileSync(log, 'utf8');
    assert.match(calls, /run --rm --no-deps -T dbclient pg_dump --format=custom/);
    assert.match(calls, /run --rm --no-deps -T dbclient sh -c .*createdb/s);
    assert.doesNotMatch(calls, /exec -T db\b/);
  });
});

test('backup import refuses a database that already has tables', () => {
  withFakeDocker(({ root, log, invoke }) => {
    const backup = join(root, 'fixture.dump');
    writeFileSync(backup, dump);
    const result = invoke(['import-backup', backup], { CP317_TEST_PSQL_OUTPUT: '12\n' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Refusing to import/);
    assert.doesNotMatch(readFileSync(log, 'utf8'), /--single-transaction/);
  });
});

test('backup import restores an empty database in one transaction and verifies every row', () => {
  withFakeDocker(({ root, log, invoke }) => {
    const backup = join(root, 'fixture.dump');
    writeFileSync(backup, dump);
    const result = invoke(['import-backup', backup], { CP317_TEST_PSQL_OUTPUT: '0\n' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Import verified/);
    assert.match(readFileSync(log, 'utf8'), /pg_restore --exit-on-error --single-transaction --no-owner --no-acl/);
  });
});

test('backup import reports imported content that differs from the backup', () => {
  withFakeDocker(({ root, invoke }) => {
    const backup = join(root, 'fixture.dump');
    writeFileSync(backup, dump);
    const result = invoke(['import-backup', backup], {
      CP317_TEST_PSQL_OUTPUT: '0\n',
      CP317_TEST_RESTORED: dump.replace('1\t1\tQuestion', '1\t1\tChanged content'),
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Import data mismatch/);
  });
});

test('incomplete dump data fails before creating a scratch database', () => {
  withFakeDocker(({ root, log, invoke }) => {
    const backup = join(root, 'incomplete.dump');
    writeFileSync(backup, `${dump}COPY public.forums_comment (id, content) FROM stdin;\n1\tunfinished`);
    const result = invoke(['restore-check', backup]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /unsupported or incomplete COPY data/);
    assert.doesNotMatch(readFileSync(log, 'utf8'), /createdb/);
  });
});

test('deployment stops before migrations when the database backup precheck fails', () => {
  const root = mkdtempSync(join(tmpdir(), 'cp317-production-'));
  try {
    const log = join(root, 'docker.log');
    const envFile = join(root, 'production.env');
    writeFileSync(envFile, '', { mode: 0o600 });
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
        CP317_KEK_FILE: '',
        CP317_AWS_IDENTITY_DIR: '',
        CP317_BEDROCK_IDENTITY_DIR: '',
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
