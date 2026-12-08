#!/usr/bin/env node
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { escapeHtml } from './lib/standalone.mjs';

const usage = 'Usage: node scripts/new-deck.mjs --out <editable.html> --slides <count> --title <title> [--plain]\nThe deck starts from the frame system (assets/frames.css). --plain leaves it out, for a deck that continues a model built on another design.';
try {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) { console.log(usage); process.exit(0); }
  const options = {};
  let frames = true;
  while (args.length) {
    const key = args.shift();
    if (key === '--frames') { frames = true; continue; }
    if (key === '--plain') { frames = false; continue; }
    if (!['--out', '--slides', '--title'].includes(key) || !args.length || args[0].startsWith('--')) throw new Error(`Unknown or incomplete argument: ${key}. ${usage}`);
    if (key in options) throw new Error(`Duplicate argument: ${key}`);
    options[key] = args.shift();
  }
  const count = Number(options['--slides']);
  if (!options['--out'] || !options['--title']?.trim() || !Number.isSafeInteger(count) || count < 1 || count > 200) throw new Error(usage);
  const output = path.resolve(options['--out']);
  const assets = fileURLToPath(new URL('../assets/', import.meta.url));
  const reference = filename => {
    const target = path.join(assets, filename);
    const relative = path.relative(path.dirname(output), target);
    return path.isAbsolute(relative) ? pathToFileURL(target).href : relative.split(path.sep).map(encodeURIComponent).join('/');
  };
  const template = await readFile(path.join(assets, 'shell.html'), 'utf8');
  const slides = Array.from({ length: count }, (_, index) => `    <section class="slide" id="slide-${index + 1}" data-title="Слайд ${index + 1}">\n      <!-- Author this slide's visual argument here. No layout is prescribed. The logo goes on the cover only. -->\n    </section>`).join('\n');
  const stylesheets = ['deck.css', ...(frames ? ['frames.css'] : [])].map(filename => `<link rel="stylesheet" href="${escapeHtml(reference(filename))}">`).join('\n  ');
  const values = { TITLE: escapeHtml(options['--title']), STYLESHEETS: stylesheets, JS: escapeHtml(reference('deck.js')), SLIDES: slides };
  const html = template.replace(/\{\{(TITLE|STYLESHEETS|JS|SLIDES)\}\}/g, (_, key) => values[key]);
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, html, { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({ status: 'editable-shell', output, slides: count, frames, canvas: { width: 1920, height: 1080 } }, null, 2));
} catch (error) {
  console.error(`New deck failed: ${error.message}`);
  process.exitCode = 1;
}
