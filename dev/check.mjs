import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? files(file) : entry.isFile() && file.endsWith('.mjs') ? [file] : [];
  });
}
function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
for (const file of [...files(path.join(root, 'skills', 'moex-presentation', 'scripts')), ...files(path.join(root, 'dev'))]) run(['--check', file]);
const tests = files(path.join(root, 'dev', 'tests')).filter(file => file.endsWith('.test.mjs'));
if (!tests.length) throw new Error('No behavioral tests found.');
run(['--test', ...tests]);
console.log('Syntax and behavioral checks passed. Inspect actual rendered slides separately.');
