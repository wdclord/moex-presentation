#!/usr/bin/env node
import { buildStandalone } from './lib/standalone.mjs';

const usage = 'Usage: node scripts/build.mjs <editable.html> --out <standalone.html> [--force]';
try {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) { console.log(usage); process.exit(0); }
  const input = args.shift();
  let output;
  let force = false;
  while (args.length) {
    const arg = args.shift();
    if (arg === '--out' && args.length && !args[0].startsWith('--')) output = args.shift();
    else if (arg === '--force') force = true;
    else throw new Error(`Unknown or incomplete argument: ${arg}. ${usage}`);
  }
  if (!input || input.startsWith('--') || !output) throw new Error(usage);
  const result = await buildStandalone(input, output, { force });
  console.log(JSON.stringify({ status: 'built', ...result }, null, 2));
} catch (error) {
  console.error(`Build failed: ${error.message}`);
  process.exitCode = 1;
}
