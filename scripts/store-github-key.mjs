import { spawnSync } from 'node:child_process';
import { constants, closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

const repository = 'cp317-org/cp317';
const githubRepository = `github.com/${repository}`;

export function storeGithubKey(environment, keyFile, run = spawnSync) {
  if (!['staging', 'production'].includes(environment) || !keyFile) {
    throw new Error('Supply --environment staging|production and --key-file /private/path/to/raw-key.');
  }
  let key;
  let descriptor;
  try {
    descriptor = openSync(keyFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(descriptor);
    if (!info.isFile() || info.size > 4096 || info.mode & 0o077
        || (process.getuid && info.uid !== process.getuid())) throw new Error();
    const buffer = Buffer.alloc(4097);
    const length = readSync(descriptor, buffer, 0, buffer.length, 0);
    if (length > 4096) throw new Error();
    key = buffer.subarray(0, length).toString('utf8').trim();
    if (!/^[A-Za-z0-9_-]{43}=$/.test(key)) throw new Error();
    const decoded = Buffer.from(key, 'base64url');
    if (decoded.length !== 32 || decoded.toString('base64url') + '=' !== key
        || new Set(decoded).size === 1 || decoded.equals(Buffer.from('0123456789abcdef0123456789abcdef'))) {
      throw new Error();
    }
  } catch {
    throw new Error('Use a private, current-user-owned regular file containing a valid random 32-byte key in URL-safe base64. Shared examples are refused.');
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }

  const invoke = (args, input) => {
    const result = run('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000 });
    if (result.error || result.status !== 0) throw new Error('GitHub secret setup failed. Check gh authentication, environment existence and permissions. Existing key material was not printed.');
    return result.stdout;
  };
  // Require an existing environment; its access protections must be reviewed first.
  invoke(['api', '--hostname', 'github.com', `repos/${repository}/environments/${environment}`]);
  let secrets;
  try {
    secrets = JSON.parse(invoke(['secret', 'list', '--repo', githubRepository, '--env', environment, '--json', 'name']));
  } catch {
    throw new Error('Cannot inspect GitHub secret metadata. No key was uploaded.');
  }
  if (!Array.isArray(secrets) || secrets.some(secret => !secret || typeof secret.name !== 'string' || secret.name === 'LOCAL_KEK_B64')) {
    throw new Error('LOCAL_KEK_B64 already exists or its metadata is unavailable. Refusing to replace it; key rotation needs a reviewed recovery plan.');
  }
  invoke(['secret', 'set', 'LOCAL_KEK_B64', '--repo', githubRepository, '--env', environment], key);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { environment: { type: 'string' }, 'key-file': { type: 'string' } } });
    storeGithubKey(values.environment, values['key-file']);
    console.log(`Saved LOCAL_KEK_B64 to the ${values.environment} GitHub environment for ${repository}. No deployment was run.`);
  } catch (error) {
    // Argument-parser errors can echo the supplied arguments; keep them private.
    console.error(error.code?.startsWith('ERR_PARSE_ARGS') ? 'Use --environment staging|production --key-file /private/path/to/raw-key.' : error.message);
    process.exitCode = 1;
  }
}
