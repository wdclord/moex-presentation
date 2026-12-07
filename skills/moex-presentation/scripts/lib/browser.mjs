import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const PACKAGES = ['playwright', 'playwright-core', '@playwright/test'];
const skillRoot = fileURLToPath(new URL('../../', import.meta.url));
const localRuntime = join(skillRoot, '.runtime');

export const BROWSER_SETUP = `Pass --browser-runtime <path to a Playwright package> or set MOEX_BROWSER_RUNTIME, or install one beside the skill:\n  npm install --prefix "${localRuntime}" playwright-core\nplaywright-core drives the installed Chrome or Edge and downloads no browser.`;

/** Places where a Playwright package may already live, nearest first. */
function searchRoots() {
  const globalRoot = process.platform === 'win32'
    ? process.env.APPDATA && join(process.env.APPDATA, 'npm')
    : join(dirname(process.execPath), '..', 'lib');
  return [process.cwd(), localRuntime, skillRoot, globalRoot].filter(Boolean);
}

/**
 * Locate a Playwright package without installing or downloading anything.
 * An explicit path (argument or MOEX_BROWSER_RUNTIME) must exist; otherwise the working
 * directory, the skill's own .runtime folder and the global npm folder are searched.
 */
export async function findBrowserRuntime(explicit) {
  const named = explicit || process.env.MOEX_BROWSER_RUNTIME;
  if (named) {
    const location = resolve(named);
    if (!await stat(location).catch(() => null)) throw new Error(`Browser runtime does not exist: ${location}`);
    return location;
  }
  for (const root of searchRoots()) {
    const require = createRequire(join(root, 'package.json'));
    for (const name of PACKAGES) {
      try { return require.resolve(name); } catch { /* keep looking */ }
    }
  }
  return null;
}

export async function loadBrowserRuntime(explicit) {
  const location = await findBrowserRuntime(explicit);
  if (!location) throw new Error(`Playwright was not found. ${BROWSER_SETUP}`);
  const info = await stat(location);
  const require = createRequire(resolve(location, info.isDirectory() ? 'package.json' : '../package.json'));
  let runtime;
  try {
    runtime = require(location);
  } catch (error) {
    throw new Error(`Cannot load Playwright from ${location}: ${error.message}`);
  }
  if (typeof runtime.chromium?.launch !== 'function') throw new Error(`The browser runtime at ${location} does not export chromium.launch.`);
  return runtime;
}

/** Start Playwright's own Chromium, or the installed Chrome or Edge when it has none. */
export async function launchBrowser(runtime) {
  const failures = [];
  for (const channel of [undefined, 'chrome', 'msedge']) {
    try {
      return await runtime.chromium.launch({ headless: true, ...(channel ? { channel } : {}) });
    } catch (error) {
      failures.push(`${channel || 'chromium'}: ${String(error.message).split('\n')[0]}`);
    }
  }
  throw new Error(`No browser could be started (${failures.join('; ')}). Install Chrome or Edge, or download Chromium for this Playwright with "npx playwright install chromium".`);
}
