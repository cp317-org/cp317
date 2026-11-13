import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
