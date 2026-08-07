import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';

const envPath = new URL('../.env.local', import.meta.url);
try {
  const contents = await readFile(envPath, 'utf8');
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || line.trimStart().startsWith('#')) continue;
    const [, key, rawValue] = match;
    process.env[key] = rawValue.replace(/^(['"])(.*)\1$/, '$2');
  }
} catch (error) {
  if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
}

const child = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
const exitCode = await new Promise(resolve => child.on('close', resolve));
process.exitCode = typeof exitCode === 'number' ? exitCode : 1;
