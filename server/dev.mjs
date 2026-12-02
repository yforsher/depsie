// Runs `tsx watch` with no input. pnpm gives each script of a parallel run an open input pipe, and
// on Windows the server process tsx starts hangs at startup while tsx waits for input on it.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tsx = fileURLToPath(import.meta.resolve('tsx/cli'));
const args = [tsx, 'watch', '--env-file-if-exists=../.env', 'src/index.ts'];
spawn(process.execPath, args, { stdio: ['ignore', 'inherit', 'inherit'] }).on('exit', (code) =>
  process.exit(code ?? 1),
);
