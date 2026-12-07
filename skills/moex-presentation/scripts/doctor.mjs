#!/usr/bin/env node
import { readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { findBrowserRuntime, loadBrowserRuntime, launchBrowser, BROWSER_SETUP } from './lib/browser.mjs';

const usage = 'Usage: node scripts/doctor.mjs [--browser-runtime path-to-playwright]\nReports whether decks can be created, built and rendered on this machine. Installs nothing.';

async function describePackage(location) {
  const directory = (await stat(location)).isDirectory() ? location : dirname(location);
  try {
    const { name, version } = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    return `${name} ${version}`;
  } catch { return 'Playwright'; }
}

try {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) { console.log(usage); process.exit(0); }
  let explicit;
  if (args.length) {
    if (args.length !== 2 || args[0] !== '--browser-runtime') throw new Error(usage);
    explicit = args[1];
  }
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) throw new Error(`Node.js ${process.versions.node} is too old: the scripts need Node.js 20 or newer.`);
  console.log(`Node.js ${process.versions.node}: ok. new-deck and build can run.`);
  const location = await findBrowserRuntime(explicit);
  if (!location) throw new Error(`Playwright was not found, so verify cannot render slides.\n${BROWSER_SETUP}`);
  console.log(`${await describePackage(location)}: ${location}`);
  const browser = await launchBrowser(await loadBrowserRuntime(location));
  const version = browser.version();
  await browser.close();
  console.log(`Browser ${version}: ok. verify can render slides.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
