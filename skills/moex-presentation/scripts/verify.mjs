#!/usr/bin/env node
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadBrowserRuntime, launchBrowser } from './lib/browser.mjs';
import { protectInputs as protectOutputInputs } from './lib/output-paths.mjs';
import { inspectCompositionInBrowser, analyzeComposition, findSplitPassages, compareWithBaseline } from './lib/composition.mjs';

const WIDTH = 1920;
const HEIGHT = 1080;
const BROWSER_WINDOW = { width: 1600, height: 768 };
const USAGE = 'Usage: node scripts/verify.mjs final.html --out render-directory [--source approved.md] [--baseline previous.html] [--window WIDTHxHEIGHT] [--browser-runtime path-to-playwright]';
const protectInputs = (output, inputs) => protectOutputInputs(output, inputs, 'Verification output would overwrite an input; choose a separate render directory');
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const normalizeText = (value) => value.normalize('NFKC').replace(/\s+/gu, ' ').trim();

export function inspectStaticHtml(html) {
  const errors = [];
  if (!/<!doctype\s+html/i.test(html)) errors.push('The document is missing <!doctype html>.');
  if (!/<html\b/i.test(html)) errors.push('The input is not a complete HTML document.');
  const sections = [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<section\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)]
    .filter((match) => {
      const attribute = /\sclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(match[0]);
      return attribute && (attribute[1] ?? attribute[2] ?? attribute[3]).split(/\s+/).includes('slide');
    }).length;
  if (!sections) errors.push('No section.slide elements were found.');
  return { errors, sections };
}

/** Read geometry only: no resizing, text changes, CSS injection, or DOM repair. */
function inspectSlideInBrowser() {
  const slides = [...document.querySelectorAll('.deck > section.slide')];
  const active = slides.filter((slide) => slide.classList.contains('is-active'));
  if (active.length !== 1) return { activeCount: active.length, index: -1, errors: ['Exactly one slide must be active.'] };
  const slide = active[0];
  const rect = slide.getBoundingClientRect();
  const errors = [];
  // In a window the bundled runtime never enlarges the slide past --deck-max-width.
  const limit = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--deck-max-width')) / 1920;
  const scale = Math.min(innerWidth / 1920, innerHeight / 1080, limit > 0 ? limit : Infinity);
  const expectedWidth = 1920 * scale;
  const expectedHeight = 1080 * scale;
  const style = getComputedStyle(slide);
  if (Math.abs(parseFloat(style.width) - 1920) > 2 || Math.abs(parseFloat(style.height) - 1080) > 2) errors.push('The logical slide canvas must remain 1920×1080 in every desktop window.');
  if (Math.abs(rect.width - expectedWidth) > 2 || Math.abs(rect.height - expectedHeight) > 2) errors.push(`Rendered slide is ${Math.round(rect.width)}×${Math.round(rect.height)}; expected a uniform desktop fit of ${Math.round(expectedWidth)}×${Math.round(expectedHeight)}.`);
  if (rect.left < -2 || rect.top < -2 || rect.right > innerWidth + 2 || rect.bottom > innerHeight + 2) errors.push('The slide canvas extends outside the desktop viewport.');
  const issues = [];
  const readability = [];
  const textLines = [];
  const smallElements = new Set();
  const walker = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  let node;
  while ((node = walker.nextNode())) {
    const text = node.textContent.replace(/\s+/g, ' ').trim();
    const element = node.parentElement;
    if (!text || !element || element.closest('script,style,noscript')) continue;
    const ancestors = [];
    let visible = true;
    for (let parent = element; parent && parent !== slide.parentElement; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) { visible = false; break; }
      ancestors.push({ element: parent, style });
    }
    if (!visible) continue;
    const renderedFontPx = parseFloat(getComputedStyle(element).fontSize) * scale;
    if (renderedFontPx < 14 && text.length > 2 && !smallElements.has(element)) {
      smallElements.add(element);
      readability.push({ reason: 'Small rendered text; inspect at actual window size.', text: text.slice(0, 160), renderedFontPx: Math.round(renderedFontPx * 10) / 10 });
    }
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const line of range.getClientRects()) {
      if (!line.width || !line.height) continue;
      textLines.push({ element, text: text.slice(0, 160), left: line.left, right: line.right, top: line.top, bottom: line.bottom, area: line.width * line.height });
      let reason = null;
      if (line.left < rect.left - 2 || line.right > rect.right + 2 || line.top < rect.top - 2 || line.bottom > rect.bottom + 2) reason = 'Text extends outside the slide canvas.';
      for (const ancestor of ancestors) {
        if (reason || ancestor.element === slide) break;
        const { style, element: box } = ancestor;
        const clipsX = /^(hidden|clip|auto|scroll)$/.test(style.overflowX);
        const clipsY = /^(hidden|clip|auto|scroll)$/.test(style.overflowY);
        if (!clipsX && !clipsY) continue;
        const bounds = box.getBoundingClientRect();
        const scaleX = box.offsetWidth ? bounds.width / box.offsetWidth : 1;
        const scaleY = box.offsetHeight ? bounds.height / box.offsetHeight : 1;
        const left = bounds.left + box.clientLeft * scaleX;
        const top = bounds.top + box.clientTop * scaleY;
        const right = left + box.clientWidth * scaleX;
        const bottom = top + box.clientHeight * scaleY;
        if ((clipsX && (line.left < left - 2 || line.right > right + 2)) || (clipsY && (line.top < top - 2 || line.bottom > bottom + 2))) reason = `Text is clipped by ${box.tagName.toLowerCase()}${box.className && typeof box.className === 'string' ? `.${box.className.trim().replace(/\s+/g, '.')}` : ''}.`;
      }
      if (reason) {
        const key = `${reason}|${text}`;
        if (!seen.has(key)) {
          seen.add(key);
          issues.push({ text: text.slice(0, 240), reason });
        }
      }
    }
  }
  const collisions = new Set();
  for (let i = 0; i < textLines.length; i++) {
    const a = textLines[i];
    for (let j = i + 1; j < textLines.length; j++) {
      const b = textLines[j];
      if (a.element === b.element || a.element.contains(b.element) || b.element.contains(a.element)) continue;
      const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (width > 3 && height > 3 && width * height > Math.min(a.area, b.area) * .2) {
        const key = `${a.text}|${b.text}`;
        if (!collisions.has(key)) {
          collisions.add(key);
          readability.push({ reason: 'Text ranges overlap; inspect whether intentional.', text: a.text, otherText: b.text });
        }
      }
    }
  }
  return {
    activeCount: 1,
    index: slides.indexOf(slide),
    title: slide.dataset.title || slide.querySelector('h1,h2')?.textContent.trim() || `Slide ${slides.indexOf(slide) + 1}`,
    text: slide.innerText,
    dimensions: { width: Math.round(rect.width), height: Math.round(rect.height) },
    errors,
    textIssues: issues,
    readabilityIssues: readability,
  };
}

function inspectResourcesInBrowser() {
  const dependencies = [];
  const add = (value, context) => {
    if (value && !/^(data:|blob:|#)/i.test(value.trim())) dependencies.push({ value: value.slice(0, 240), context });
  };
  for (const element of document.querySelectorAll('script[src],img[src],source[src],video[src],audio[src],iframe[src],embed[src],track[src],input[type="image"][src],object[data],image,use,feImage')) {
    add(element.getAttribute('src') || element.getAttribute('data') || element.getAttribute('href') || element.getAttribute('xlink:href'), element.tagName.toLowerCase());
  }
  for (const element of document.querySelectorAll('link[href]')) {
    if (/(stylesheet|preload|modulepreload|icon)/i.test(element.rel)) add(element.getAttribute('href'), `link:${element.rel}`);
  }
  for (const element of document.querySelectorAll('[poster]')) add(element.getAttribute('poster'), 'video poster');
  for (const element of document.querySelectorAll('[srcset]')) {
    // Data URLs contain commas, so splitting on every comma corrupts valid images.
    const value = element.getAttribute('srcset');
    const remaining = value.replace(/(?:data:|blob:)[^\s]+/gi, '').replace(/(?:^|\s)\d+(?:\.\d+)?[wx](?=\s|,|$)/g, '').replace(/[,\s]+/g, '');
    if (remaining) add(remaining, 'srcset');
  }
  const css = [...document.querySelectorAll('style')].map((style) => style.textContent).concat([...document.querySelectorAll('[style]')].map((element) => element.getAttribute('style'))).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const match of css.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)) add(match[2], 'CSS url');
  for (const match of css.matchAll(/@import\s+['"]([^'"]+)['"]/gi)) add(match[1], 'CSS import');
  return dependencies;
}

export function compareSource(source, renderedText) {
  const visible = normalizeText(renderedText);
  const blocks = source.replace(/```[\s\S]*?```/g, '').split(/\r?\n\s*\r?\n/);
  const missing = [];
  const checked = new Set();
  for (let block of blocks) {
    block = block.replace(/^\s*#{1,6}\s+/gm, '').replace(/^\s*[-*+]\s+/gm, '').replace(/^\s*\d+[.)]\s+/gm, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '');
    const text = normalizeText(block);
    if (!/[\p{L}\p{N}]/u.test(text) || checked.has(text)) continue;
    checked.add(text);
    const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Short facts must not match inside another word or number (60 != 160).
    const found = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(visible);
    if (!found) missing.push(text.slice(0, 300));
  }
  return { status: !checked.size ? 'unchecked' : missing.length ? 'review-needed' : 'matched', checkedPassages: checked.size, matchedPassages: checked.size - missing.length, unmatchedPassages: missing, note: 'A text comparison aid, not semantic approval. Layout order or punctuation may cause warnings. Review the approved source; never shorten it to satisfy this check.' };
}

export function parseBrowserWindow(value) {
  const match = typeof value === 'string' ? /^(\d+)x(\d+)$/i.exec(value) : null;
  const viewport = match ? { width: Number(match[1]), height: Number(match[2]) } : value;
  if (!viewport || ![viewport.width, viewport.height].every(dimension => Number.isSafeInteger(dimension) && dimension > 0 && dimension <= 8192)) {
    throw new Error('Browser window must be WIDTHxHEIGHT with integer dimensions from 1 to 8192 pixels.');
  }
  return { width: viewport.width, height: viewport.height };
}

/**
 * Chromium on a busy machine occasionally fails one capture with "Unable to capture screenshot" and
 * succeeds on the next. That says nothing about the deck, so the capture is tried once more.
 */
export async function capture(page, options) {
  try {
    return await page.screenshot(options);
  } catch (error) {
    if (!/Unable to capture screenshot/i.test(String(error?.message))) throw error;
    await page.waitForTimeout(300);
    return page.screenshot(options);
  }
}

async function createContactSheet(browser, out, slides, inputs) {
  const cards = slides.filter((slide) => slide.screenshot).map((slide) => `<figure><img src="${escapeHtml(slide.screenshot)}" alt="Slide ${slide.number}"><figcaption>${slide.number}. ${escapeHtml(slide.title)}</figcaption></figure>`).join('\n');
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Slide contact sheet</title><style>*{box-sizing:border-box}body{margin:0;padding:24px;background:#e7e9ed;color:#1d2228;font:17px Arial,sans-serif}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}figure{margin:0;min-width:0;background:#fff}img{display:block;width:100%;aspect-ratio:16/9}figcaption{padding:10px 12px;overflow-wrap:anywhere}</style><body><main class="grid">${cards}</main></body></html>`;
  await protectInputs(join(out, 'contact-sheet.html'), inputs);
  await protectInputs(join(out, 'contact-sheet.png'), inputs);
  await writeFile(join(out, 'contact-sheet.html'), html, 'utf8');
  const page = await browser.newPage({ viewport: { width: 1800, height: 1000 }, deviceScaleFactor: 1 });
  try {
    await page.goto(pathToFileURL(join(out, 'contact-sheet.html')).href);
    await capture(page, { path: join(out, 'contact-sheet.png'), fullPage: true, animations: 'disabled' });
  } finally { await page.close(); }
}

async function createComparisonSheet(browser, out, comparison, slides, inputs) {
  const figure = (image, caption) => `<figure>${image ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(caption)}">` : '<div class="none">no counterpart</div>'}<figcaption>${escapeHtml(caption)}</figcaption></figure>`;
  const rows = slides.filter((slide) => slide.screenshot).map((slide) => {
    const pair = comparison.pairs.find((item) => item.current === slide.number);
    const previous = pair && comparison.screenshots[pair.baseline - 1];
    return `${figure(previous, pair ? `Previous · ${pair.baseline}` : 'Previous')}${figure(slide.screenshot, `Current · ${slide.number}. ${slide.title}`)}`;
  }).join('\n');
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Previous and current slides</title><style>*{box-sizing:border-box}body{margin:0;padding:24px;background:#e7e9ed;color:#1d2228;font:17px Arial,sans-serif}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}figure{margin:0;min-width:0;background:#fff}img,.none{display:block;width:100%;aspect-ratio:16/9}.none{display:grid;place-items:center;color:#62676b}figcaption{padding:10px 12px;overflow-wrap:anywhere}</style><body><main class="grid">${rows}</main></body></html>`;
  await protectInputs(join(out, 'comparison.html'), inputs);
  await protectInputs(join(out, 'comparison.png'), inputs);
  await writeFile(join(out, 'comparison.html'), html, 'utf8');
  const page = await browser.newPage({ viewport: { width: 1800, height: 1000 }, deviceScaleFactor: 1 });
  try {
    await page.goto(pathToFileURL(join(out, 'comparison.html')).href);
    await capture(page, { path: join(out, 'comparison.png'), fullPage: true, animations: 'disabled' });
  } finally { await page.close(); }
}

/** Render the accepted previous version for comparison. It may use an older runtime, so only keyboard navigation is assumed. */
async function readBaseline(browser, baseline, out, inputs, options) {
  const result = { slides: [], screenshots: [], errors: [] };
  const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1, reducedMotion: 'reduce', offline: true });
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(baseline).href, { waitUntil: 'load', timeout: 15000 });
    await page.evaluate(() => document.fonts.ready);
    const count = await page.locator('section.slide').count();
    if (!count) result.errors.push('The baseline has no section.slide elements.');
    await mkdir(join(out, 'baseline'), { recursive: true });
    if (count) await page.keyboard.press('Home');
    for (let index = 0; index < count; index++) {
      if (index) await page.keyboard.press('ArrowRight');
      try {
        await page.waitForFunction((expected) => {
          const slides = [...document.querySelectorAll('section.slide')];
          const current = slides.findIndex((slide) => slide.classList.contains('is-active'));
          return (current >= 0 ? current : slides.findIndex((slide) => slide.classList.contains('active'))) === expected;
        }, index, { timeout: options.navigationTimeoutMs || 1500 });
      } catch {
        result.errors.push(`The baseline did not show slide ${index + 1} after keyboard navigation; later slides were not compared.`);
        break;
      }
      await page.waitForTimeout(options.baselineSettleMs ?? 250);
      const inspected = await page.evaluate(inspectCompositionInBrowser);
      if (!inspected) { result.errors.push(`Baseline slide ${index + 1} could not be read.`); break; }
      const name = `baseline/slide-${String(index + 1).padStart(2, '0')}.png`;
      await protectInputs(join(out, name), inputs);
      await capture(page, { path: join(out, name), animations: 'disabled' });
      result.slides.push(inspected);
      result.screenshots.push(name);
    }
  } finally { await context.close(); }
  return result;
}

export async function verifyDeck(options) {
  const deck = resolve(options.deck);
  const out = resolve(options.out);
  const browserWindow = parseBrowserWindow(options.browserWindow ?? BROWSER_WINDOW);
  const baseline = options.baseline ? resolve(options.baseline) : null;
  const inputs = [deck, ...(options.source ? [resolve(options.source)] : []), ...(baseline ? [baseline] : [])];
  // Check fixed names before creating anything, including the error report.
  for (const name of ['report.json', 'contact-sheet.html', 'contact-sheet.png', 'comparison.html', 'comparison.png']) await protectInputs(join(out, name), inputs);
  await mkdir(out, { recursive: true });
  const report = {
    deck,
    viewport: { width: WIDTH, height: HEIGHT },
    technicalStatus: 'failed',
    visualQuality: 'requires inspection of every screenshot',
    errors: [], warnings: [], slides: [], navigation: [],
    browserWindow: { viewport: browserWindow, slides: [] },
  };
  let browser;
  try {
    const html = await readFile(deck, 'utf8');
    const staticResult = inspectStaticHtml(html);
    report.errors.push(...staticResult.errors);
    if (staticResult.errors.length) throw new Error('Static document checks failed.');
    // Read the approved source once, before starting an expensive render. A
    // missing source must fail before browser discovery or image generation.
    const source = options.source ? await readFile(resolve(options.source), 'utf8') : null;
    // The previous version must be readable before the expensive render as well.
    if (baseline) await readFile(baseline, 'utf8');
    browser = await launchBrowser(await loadBrowserRuntime(options.browserRuntime));
    const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1, reducedMotion: 'reduce', offline: true });
    const page = await context.newPage();
    const runtimeErrors = new Set();
    page.on('pageerror', (error) => runtimeErrors.add(`JavaScript: ${error.message}`));
    page.on('console', (message) => { if (message.type() === 'error') runtimeErrors.add(`Console: ${message.text()}`); });
    page.on('requestfailed', (request) => runtimeErrors.add(`Resource failed: ${request.url().slice(0, 240)} (${request.failure()?.errorText || 'unknown error'})`));
    page.on('request', (request) => {
      if (request.url() !== pathToFileURL(deck).href && !/^(data:|blob:)/i.test(request.url())) runtimeErrors.add(`Standalone document requested a dependency: ${request.url().slice(0, 240)}`);
    });
    await page.goto(pathToFileURL(deck).href, { waitUntil: 'load', timeout: 15000 });
    await page.evaluate(() => document.fonts.ready);
    const failedFonts = await page.evaluate(() => [...document.fonts].filter((font) => font.status === 'error').map((font) => font.family));
    for (const font of failedFonts) report.errors.push(`Font failed to load: ${font}`);
    try {
      await page.waitForFunction(() => document.documentElement.dataset.deckReady === 'true', undefined, { timeout: options.readyTimeoutMs || 5000 });
    } catch { report.errors.push('The slide runtime did not signal readiness (data-deck-ready="true").'); }
    const resources = await page.evaluate(inspectResourcesInBrowser);
    for (const resource of resources) report.errors.push(`Non-standalone ${resource.context}: ${resource.value}`);
    const count = await page.locator('.deck > section.slide').count();
    report.slideCount = count;
    if (!count) report.errors.push('No slides exist inside .deck.');
    const allSlides = await page.locator('section.slide').count();
    if (count !== allSlides) report.errors.push(`Found ${allSlides} section.slide elements, but ${count} are direct children of .deck.`);
    const text = [];
    const composition = [];
    async function navigate(key, expected, viewport = 'full-size') {
      await page.keyboard.press(key);
      return checkNavigation(key, expected, viewport);
    }
    async function checkNavigation(key, expected, viewport = 'full-size') {
      let passed = true;
      try {
        await page.waitForFunction((index) => {
          const slides = [...document.querySelectorAll('.deck > section.slide')];
          return slides.filter((slide) => slide.classList.contains('is-active')).length === 1 && slides[index]?.classList.contains('is-active');
        }, expected, { timeout: options.navigationTimeoutMs || 1200 });
      } catch { passed = false; report.errors.push(`${viewport}: ${key} did not activate slide ${expected + 1}.`); }
      report.navigation.push({ key, expectedSlide: expected + 1, passed, viewport });
      // A font used only by a later slide may start loading after navigation.
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      return passed;
    }
    if (count) await navigate('Home', 0);
    for (let index = 0; index < count; index++) {
      if (index) await navigate('ArrowRight', index);
      const inspected = await page.evaluate(inspectSlideInBrowser);
      const slide = { number: index + 1, title: inspected.title || `Slide ${index + 1}`, dimensions: inspected.dimensions, errors: inspected.errors, textIssues: inspected.textIssues || [], readabilityIssues: inspected.readabilityIssues || [] };
      if (inspected.index !== index) slide.errors.push(`Expected slide ${index + 1}, but active index was ${inspected.index + 1}.`);
      else {
        text.push(inspected.text || '');
        const shape = await page.evaluate(inspectCompositionInBrowser);
        if (shape) composition.push(shape);
        slide.screenshot = `slide-${String(index + 1).padStart(2, '0')}.png`;
        await protectInputs(join(out, slide.screenshot), inputs);
        await capture(page, { path: join(out, slide.screenshot), animations: 'disabled' });
      }
      if (slide.errors.length || slide.textIssues.length) report.errors.push(`Slide ${index + 1}: ${[...slide.errors, ...slide.textIssues.map((issue) => `${issue.reason} ${issue.text}`)].join(' ')}`);
      report.slides.push(slide);
    }
    if (count > 1) {
      await navigate('ArrowLeft', count - 2);
      await navigate('End', count - 1);
      await navigate('Home', 0);
      await checkPointerNavigation('full-size');
    }
    async function checkPointerNavigation(viewport) {
      await navigate('Home', 0, viewport);
      const bounds = await page.locator('.deck').boundingBox();
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 20);
      for (let expected = 1; expected <= Math.min(count - 1, 3); expected++) {
        if (expected > 1) await page.waitForTimeout(110);
        await page.mouse.wheel(0, 120);
        await checkNavigation('wheel-forward', expected, viewport);
      }
      await page.mouse.wheel(0, -120);
      await checkNavigation('wheel-reverse', Math.min(count - 1, 3) - 1, viewport);
      const buttons = page.locator('.deck-progress-segment');
      if (await buttons.count() !== count) {
        report.errors.push(`${viewport}: expected one clickable progress segment per slide.`);
      } else {
        for (const expected of [count - 1, 0]) {
          try {
            await buttons.nth(expected).click({ timeout: options.navigationTimeoutMs || 1200 });
            await checkNavigation('progress-click', expected, viewport);
          } catch { report.errors.push(`${viewport}: progress segment ${expected + 1} cannot be clicked.`); }
        }
      }
    }
    // Exercise the real resize handler: ordinary browser chrome leaves a viewport
    // that is not 16:9. Keep the same document and navigate every slide again.
    await page.setViewportSize(browserWindow);
    if (count) await navigate('Home', 0, 'browser-window');
    for (let index = 0; index < count; index++) {
      if (index) await navigate('ArrowRight', index, 'browser-window');
      const inspected = await page.evaluate(inspectSlideInBrowser);
      const slide = { number: index + 1, dimensions: inspected.dimensions, errors: inspected.errors, textIssues: inspected.textIssues || [], readabilityIssues: inspected.readabilityIssues || [] };
      if (inspected.index !== index) slide.errors.push(`Expected slide ${index + 1}, but active index was ${inspected.index + 1}.`);
      else {
        slide.screenshot = `browser-window/slide-${String(index + 1).padStart(2, '0')}.png`;
        await protectInputs(join(out, slide.screenshot), inputs);
        await mkdir(join(out, 'browser-window'), { recursive: true });
        await capture(page, { path: join(out, slide.screenshot), animations: 'disabled' });
      }
      if (slide.errors.length || slide.textIssues.length) report.errors.push(`Browser window ${browserWindow.width}×${browserWindow.height}, slide ${index + 1}: ${[...slide.errors, ...slide.textIssues.map((issue) => `${issue.reason} ${issue.text}`)].join(' ')}`);
      report.browserWindow.slides.push(slide);
    }
    if (count > 1) await checkPointerNavigation('browser-window');
    const readabilityCount = [...report.slides, ...report.browserWindow.slides].reduce((sum, slide) => sum + slide.readabilityIssues.length, 0);
    if (readabilityCount) report.warnings.push(`${readabilityCount} readability observations require image inspection; these are heuristics, not design failures.`);
    if (options.source) {
      report.sourceComparison = compareSource(source, text.join('\n'));
      if (report.sourceComparison.unmatchedPassages.length) report.warnings.push(`${report.sourceComparison.unmatchedPassages.length} approved source passages need manual comparison.`);
      if (report.sourceComparison.status === 'unchecked') report.warnings.push('No meaningful source passages were checked. Source coverage is not established.');
    }
    await context.close();
    report.errors.push(...runtimeErrors);
    // Composition observations are questions for the designer. They are never errors.
    if (count && composition.length === count) {
      report.composition = analyzeComposition(composition);
      if (source) report.composition.observations.push(...findSplitPassages(source, composition));
      if (baseline) {
        const previous = await readBaseline(browser, baseline, out, inputs, options);
        report.baselineComparison = { baseline, screenshots: previous.screenshots, errors: previous.errors, ...compareWithBaseline(previous.slides, composition) };
        if (previous.errors.length) report.warnings.push(`Baseline comparison is incomplete: ${previous.errors.join(' ')}`);
      }
      const observed = report.composition.observations.length + (report.baselineComparison?.observations.length || 0);
      if (observed) report.warnings.push(`${observed} composition observations: settle each on the rendered slide — change the layout or name why it stays. They are questions, not design failures.`);
    }
    if (report.slides.some((slide) => slide.screenshot)) {
      await createContactSheet(browser, out, report.slides, inputs);
      report.contactSheet = { html: 'contact-sheet.html', image: 'contact-sheet.png' };
      if (report.baselineComparison?.screenshots.length) {
        await createComparisonSheet(browser, out, report.baselineComparison, report.slides, inputs);
        report.baselineComparison.sheet = { html: 'comparison.html', image: 'comparison.png' };
      }
    }
  } catch (error) {
    if (error.message !== 'Static document checks failed.') report.errors.push(error.message);
  } finally {
    if (browser) await browser.close();
    report.errors = [...new Set(report.errors)];
    report.technicalStatus = report.errors.length ? 'failed' : 'passed';
    await protectInputs(join(out, 'report.json'), inputs);
    await writeFile(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  return report;
}

export function parseArgs(args) {
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') return { help: true };
    if (argument.startsWith('--')) {
      const key = { '--out': 'out', '--browser-runtime': 'browserRuntime', '--source': 'source', '--baseline': 'baseline', '--window': 'browserWindow' }[argument];
      if (!key) throw new Error(`Unknown option: ${argument}`);
      if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`Missing value for ${argument}.`);
      if (options[key]) throw new Error(`Duplicate option: ${argument}`);
      options[key] = key === 'browserWindow' ? parseBrowserWindow(args[++index]) : args[++index];
    } else if (options.deck) throw new Error(`Unexpected argument: ${argument}`);
    else options.deck = argument;
  }
  if (!options.deck || !options.out) throw new Error(USAGE);
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) console.log(`${USAGE}\nCreates report.json, full-size slide-XX.png, browser-window/slide-XX.png and a contact sheet. Playwright is found automatically (working directory, the skill's .runtime folder, global npm) unless --browser-runtime or MOEX_BROWSER_RUNTIME names it; without a downloaded Chromium the installed Chrome or Edge is used. Every slide is checked at 1920×1080 and the requested browser viewport (default 1600×768). Composition observations (empty surfaces, repeated silhouettes, red accents, phrases cut by styling) are printed for inspection. With --baseline the accepted previous version is rendered into baseline/, paired in comparison.png and compared for order, titles, text, rank and grouping. Technical checks do not assess design quality.`);
    else {
      const report = await verifyDeck(options);
      console.log(`${basename(report.deck)}: technical checks ${report.technicalStatus}; ${report.slides.length} slides. Inspect every slide image for meaning, hierarchy, readability and visual quality.\n${join(resolve(options.out), 'report.json')}`);
      const observations = [...(report.composition?.observations || []), ...(report.baselineComparison?.observations || [])];
      if (observations.length) console.log(`\nComposition observations — settle each on the rendered slide (change the layout or name why it stays):\n${observations.map((item) => `- ${item.message}`).join('\n')}`);
      if (report.baselineComparison?.sheet) console.log(`\nPrevious and current slides side by side: ${join(resolve(options.out), report.baselineComparison.sheet.image)}`);
      if (report.errors.length) console.error(report.errors.join('\n'));
      process.exitCode = report.technicalStatus === 'passed' ? 0 : 1;
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
