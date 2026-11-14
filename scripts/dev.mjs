import { runLocalCommand } from './local-compose.mjs';

process.exitCode = runLocalCommand('start');
