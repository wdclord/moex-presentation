import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildStandalone, escapeHtml } from '../../skills/moex-presentation/scripts/lib/standalone.mjs';
import { findBrowserRuntime, loadBrowserRuntime, launchBrowser } from '../../skills/moex-presentation/scripts/lib/browser.mjs';

const runtime = await findBrowserRuntime().catch(() => null);
const hasRuntime = Boolean(runtime);
if (!hasRuntime && (/^(1|true)$/i.test(process.env.CI || '') || process.env.MOEX_REQUIRE_BROWSER === '1')) {
  throw new Error('Browser tests are required but no Playwright package was found. Set MOEX_BROWSER_RUNTIME to the installed package.');
}
const root = fileURLToPath(new URL('../../skills/moex-presentation/', import.meta.url));
const css = pathToFileURL(path.join(root, 'assets/deck.css')).href;
const js = pathToFileURL(path.join(root, 'assets/deck.js')).href;

test('standalone desktop deck supports real keyboard, wheel, hash, fitting and print', { skip: !hasRuntime, timeout: 30000 }, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'moex-runtime-'));
  t.after(async () => {
    assert.ok(directory.startsWith(path.join(os.tmpdir(), 'moex-runtime-')));
    await rm(directory, { recursive: true, force: true });
  });
  const input = path.join(directory, 'editable.html');
  const output = path.join(directory, 'standalone.html');
  const source = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Runtime test</title><link rel="stylesheet" href="${escapeHtml(css)}"></head><body><main class="deck"><section class="slide" data-title="Первый"><h1>Утверждённый заголовок</h1><input aria-label="Note"></section><section class="slide" id="detail" data-title="Второй"><h2>Второй</h2><a href="#slide-3">Следующий</a></section><section class="slide"><h2>Последний</h2></section></main><script src="${escapeHtml(js)}"></script></body></html>`;
  await writeFile(input, source);
  await buildStandalone(input, output);
  const browser = await launchBrowser(await loadBrowserRuntime(runtime));
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, offline: true });
  const page = await context.newPage();
  const errors = [];
  const network = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
  await page.goto(pathToFileURL(output).href);
  await page.waitForFunction(() => document.documentElement.dataset.deckReady === 'true');
  await page.evaluate(() => document.fonts.ready);
  const expectProgress = async expected => {
    const geometry = await page.evaluate(() => {
      const bounds = node => {
        const { left, right, bottom, width, height } = node.getBoundingClientRect();
        return { left, right, bottom, width, height };
      };
      const progress = document.querySelector('.deck-progress');
      return {
        slide: bounds(document.querySelector('.slide.is-active')),
        progress: bounds(progress),
        tag: progress.tagName,
        label: progress.getAttribute('aria-label'),
        insideDeck: progress.parentElement.matches('.deck'),
        segments: [...progress.querySelectorAll('.deck-progress-segment')].map(segment => ({
          ...bounds(segment),
          tag: segment.tagName,
          type: segment.type,
          active: segment.classList.contains('is-active'),
          current: segment.getAttribute('aria-current'),
          color: getComputedStyle(segment).backgroundColor
        })),
        fills: document.querySelectorAll('.deck-progress-fill').length,
        count: document.querySelectorAll('.deck > .slide').length,
        viewport: `${innerWidth}×${innerHeight}`
      };
    });
    const close = (actual, wanted, label) => assert.ok(Math.abs(actual - wanted) < 0.5, `${geometry.viewport}, slide ${expected + 1}: ${label}; expected ${wanted}, got ${actual}`);
    const scale = geometry.slide.width / 1920;
    assert.equal(geometry.tag, 'NAV');
    assert.equal(geometry.label, 'Навигация по слайдам');
    assert.equal(geometry.insideDeck, true);
    assert.equal(geometry.fills, 0);
    assert.equal(geometry.segments.length, geometry.count);
    close(geometry.progress.left, geometry.slide.left + 72 * scale, 'navigation uses the original left inset');
    close(geometry.progress.right, geometry.slide.right - 72 * scale, 'navigation uses the original right inset');
    close(geometry.progress.bottom, geometry.slide.bottom - 18 * scale, 'navigation uses the original bottom inset');
    close(geometry.progress.height, 4 * scale, 'navigation remains a four-pixel line at logical size');
    const segmentWidth = (geometry.progress.width - 8 * scale * (geometry.count - 1)) / geometry.count;
    geometry.segments.forEach((segment, index) => {
      assert.equal(segment.tag, 'BUTTON');
      assert.equal(segment.type, 'button');
      assert.equal(segment.active, index === expected);
      assert.equal(segment.current, index === expected ? 'step' : null);
      assert.equal(segment.color, index === expected ? 'rgb(227, 38, 54)' : 'rgb(203, 208, 210)');
      close(segment.height, 4 * scale, `segment ${index + 1} preserves the original thickness`);
      close(segment.width, segmentWidth, `segment ${index + 1} has equal width`);
      close(segment.left, geometry.progress.left + index * (segmentWidth + 8 * scale), `segment ${index + 1} preserves the original gap`);
      close(segment.bottom, geometry.progress.bottom, `segment ${index + 1} shares the navigation baseline`);
    });
  };
  const expectIndex = async expected => {
    await page.waitForFunction(index => window.moexDeck.index === index, expected);
    assert.equal(await page.locator('.slide.is-active').count(), 1);
    const states = await page.locator('.slide').evaluateAll(slides => slides.map(slide => ({ inert: slide.inert, hidden: slide.hidden, ariaHidden: slide.getAttribute('aria-hidden') })));
    states.forEach((state, index) => assert.deepEqual(state, { inert: index !== expected, hidden: index !== expected, ariaHidden: String(index !== expected) }));
    await expectProgress(expected);
  };
  await expectIndex(0);
  assert.equal(await page.evaluate(() => document.fonts.check('30px Inter')), true);
  assert.equal(await page.locator('.slide.is-active').evaluate(node => getComputedStyle(node).width), '1920px');
  const segments = page.locator('.deck-progress-segment');
  await segments.nth(2).click(); await expectIndex(2);
  await segments.nth(0).focus();
  await page.keyboard.press('Enter'); await expectIndex(0);
  await segments.nth(1).focus();
  await page.keyboard.press('Space'); await expectIndex(1);
  await segments.nth(0).click(); await expectIndex(0);
  await page.keyboard.press('ArrowRight'); await expectIndex(1);
  await page.keyboard.press('ArrowLeft'); await expectIndex(0);
  await segments.nth(0).blur();
  await page.mouse.wheel(0, 100);
  await expectIndex(1);
  await page.keyboard.press('End'); await expectIndex(2);
  await page.keyboard.press('ArrowRight'); await expectIndex(2);
  await page.keyboard.press('Home'); await expectIndex(0);
  await page.keyboard.press('ArrowLeft'); await expectIndex(0);
  await page.keyboard.press('PageDown'); await expectIndex(1);
  await page.keyboard.press('PageUp'); await expectIndex(0);
  await page.keyboard.press('Space'); await expectIndex(1);
  await page.keyboard.press('Shift+Space'); await expectIndex(0);
  await page.locator('input').focus();
  await page.keyboard.press('End'); await expectIndex(0);
  await page.locator('input').blur();
  await page.evaluate(() => { location.hash = '#detail'; }); await expectIndex(1);
  await page.locator('a').click(); await expectIndex(2);
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.deckReady === 'true');
  await expectIndex(2);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForFunction(() => Math.abs(document.querySelector('.slide.is-active').getBoundingClientRect().width - 1280) < 0.1);
  assert.equal(await page.locator('.slide.is-active').evaluate(node => getComputedStyle(node).width), '1920px');
  const bounds = await page.locator('.slide.is-active').boundingBox();
  assert.ok(Math.abs(bounds.height - 720) < 0.1);
  for (const viewport of [{ width: 1600, height: 768 }, { width: 1920, height: 1080 }, { width: 1600, height: 768 }]) {
    await page.setViewportSize(viewport);
    const expectedWidth = Math.min(viewport.width / 1920, viewport.height / 1080) * 1920;
    await page.waitForFunction(width => Math.abs(document.querySelector('.slide.is-active').getBoundingClientRect().width - width) < 0.1, expectedWidth);
    await page.keyboard.press('Home'); await expectIndex(0);
    await page.keyboard.press('ArrowRight'); await expectIndex(1);
    await page.keyboard.press('End'); await expectIndex(2);
  }
  await page.emulateMedia({ media: 'print' });
  const printed = await page.locator('.slide').evaluateAll(slides => slides.map(slide => ({ display: getComputedStyle(slide).display, y: slide.getBoundingClientRect().top })));
  assert.deepEqual(printed.map(item => item.display), ['block', 'block', 'block']);
  assert.deepEqual(printed.map(item => item.y), [0, 1080, 2160]);
  assert.equal(await page.locator('.deck-progress').evaluate(node => getComputedStyle(node).display), 'none');
  assert.deepEqual(network, []);
  assert.deepEqual(errors, []);
  assert.equal(await readFile(input, 'utf8'), source);
});

test('a window never enlarges the slide past --deck-max-width, while fullscreen and an opt-out fill it', { skip: !hasRuntime, timeout: 30000 }, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'moex-runtime-'));
  t.after(async () => {
    assert.ok(directory.startsWith(path.join(os.tmpdir(), 'moex-runtime-')));
    await rm(directory, { recursive: true, force: true });
  });
  const input = path.join(directory, 'work.html');
  const output = path.join(directory, 'deck.html');
  await writeFile(input, `<!doctype html><html><head><title>Scale</title><link rel="stylesheet" href="${escapeHtml(css)}"></head><body><main class="deck"><section class="slide"><h1>One</h1></section><section class="slide"><h1>Two</h1></section></main><script src="${escapeHtml(js)}"></script></body></html>`);
  await buildStandalone(input, output);
  const browser = await launchBrowser(await loadBrowserRuntime(runtime));
  t.after(() => browser.close());
  // A 4K monitor at 150% scaling: the maximised window is wider and taller than the canvas.
  const context = await browser.newContext({ viewport: { width: 2560, height: 1300 }, screen: { width: 2560, height: 1440 } });
  const page = await context.newPage();
  await page.goto(pathToFileURL(output).href);
  await page.waitForFunction(() => document.documentElement.dataset.deckReady === 'true');
  const slide = () => page.locator('.slide.is-active').evaluate(node => {
    const { left, top, width, height } = node.getBoundingClientRect();
    return { left, top, width, height, viewport: [innerWidth, innerHeight] };
  });
  const expectWidth = async (wanted, label) => {
    await page.waitForFunction(width => Math.abs(document.querySelector('.slide.is-active').getBoundingClientRect().width - width) < 0.5, wanted, { timeout: 3000 }).catch(() => {});
    const actual = await slide();
    assert.ok(Math.abs(actual.width - wanted) < 0.5, `${label}: expected ${wanted}, got ${actual.width}`);
    assert.ok(Math.abs(actual.height - wanted * 9 / 16) < 0.5, `${label}: the slide stays 16:9`);
    assert.ok(Math.abs(actual.left - (actual.viewport[0] - actual.width) / 2) < 0.5 && Math.abs(actual.top - (actual.viewport[1] - actual.height) / 2) < 0.5, `${label}: the slide stays centred`);
  };
  const setLimit = value => page.evaluate(limit => {
    document.documentElement.style.setProperty('--deck-max-width', limit);
    dispatchEvent(new Event('resize'));
  }, value);
  await expectWidth(1920, 'large window');
  await page.setViewportSize({ width: 1600, height: 768 });
  await expectWidth(768 * 16 / 9, 'a smaller window still fits the whole slide');
  await page.setViewportSize({ width: 2560, height: 1300 });
  await expectWidth(1920, 'back to the large window');
  await setLimit('1600px');
  await expectWidth(1600, 'a deck may ask for a smaller reading size');
  await setLimit('none');
  await expectWidth(1300 * 16 / 9, 'a deck may opt out and fill the window');
  await setLimit('1920px');
  await expectWidth(1920, 'default limit restored');
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => Boolean(document.fullscreenElement));
  const shown = await slide();
  assert.ok(shown.viewport[0] > 1920, 'the fullscreen viewport is larger than the canvas in this test');
  await expectWidth(Math.min(shown.viewport[0], shown.viewport[1] * 16 / 9), 'fullscreen fills the screen');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => window.moexDeck.index), 1);
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => !document.fullscreenElement);
  await expectWidth(1920, 'leaving fullscreen restores the limit');
});

test('the window around the canvas continues the current slide background unless the deck fixes a colour', { skip: !hasRuntime, timeout: 30000 }, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'moex-runtime-'));
  t.after(async () => {
    assert.ok(directory.startsWith(path.join(os.tmpdir(), 'moex-runtime-')));
    await rm(directory, { recursive: true, force: true });
  });
  const build = async (name, extra) => {
    const input = path.join(directory, `${name}-work.html`);
    const output = path.join(directory, `${name}.html`);
    await writeFile(input, `<!doctype html><html><head><title>Surround</title><link rel="stylesheet" href="${escapeHtml(css)}"><style>.grey{background:#f2f2f2}.red{background:#ff0508}.clear{background:transparent}${extra}</style></head><body><main class="deck"><section class="slide grey"><h1>One</h1></section><section class="slide red"><h1>Two</h1></section><section class="slide clear"><h1>Three</h1></section></main><script src="${escapeHtml(js)}"></script></body></html>`);
    await buildStandalone(input, output);
    return output;
  };
  const following = await build('following', '');
  const fixed = await build('fixed', ':root{--deck-surround:#33373b}');
  const browser = await launchBrowser(await loadBrowserRuntime(runtime));
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 2560, height: 1300 } });
  const surround = () => page.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).backgroundColor]);
  const open = async file => {
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => document.documentElement.dataset.deckReady === 'true');
  };

  await open(following);
  assert.deepEqual(await surround(), ['rgb(242, 242, 242)', 'rgb(242, 242, 242)'], 'the surround takes the first slide background');
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await surround(), ['rgb(255, 5, 8)', 'rgb(255, 5, 8)'], 'the surround follows the next slide');
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await surround(), ['rgb(255, 255, 255)', 'rgb(255, 255, 255)'], 'a slide without a background colour leaves a white surround');
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => window.moexDeck.goTo(1));
  assert.deepEqual(await surround(), ['rgb(255, 255, 255)', 'rgb(255, 255, 255)'], 'a printed page stays white around the slides');
  await page.emulateMedia({ media: 'screen' });

  await open(fixed);
  assert.deepEqual(await surround(), ['rgb(51, 55, 59)', 'rgb(51, 55, 59)'], 'a deck may fix the surround colour');
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await surround(), ['rgb(51, 55, 59)', 'rgb(51, 55, 59)'], 'a fixed surround does not follow the slides');
});

test('wheel navigation follows consecutive detents and reverses immediately in a browser window', { skip: !hasRuntime, timeout: 30000 }, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'moex-runtime-'));
  t.after(async () => {
    assert.ok(directory.startsWith(path.join(os.tmpdir(), 'moex-runtime-')));
    await rm(directory, { recursive: true, force: true });
  });
  const input = path.join(directory, 'work.html');
  const output = path.join(directory, 'deck.html');
  const slides = Array.from({ length: 6 }, (_, index) => `<section class="slide"><h1>Slide ${index + 1}</h1><input aria-label="Note"></section>`).join('');
  await writeFile(input, `<!doctype html><html><head><title>Wheel</title><link rel="stylesheet" href="${escapeHtml(css)}"></head><body><main class="deck">${slides}</main><script src="${escapeHtml(js)}"></script></body></html>`);
  await buildStandalone(input, output);
  const browser = await launchBrowser(await loadBrowserRuntime(runtime));
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 760 } });
  await page.clock.install({ time: new Date('2026-09-24T12:00:00Z') });
  await page.goto(pathToFileURL(output).href);
  await page.waitForFunction(() => document.documentElement.dataset.deckReady === 'true');
  await page.clock.pauseAt(new Date('2026-09-24T13:00:00Z'));
  const wheel = async (deltaY, expected, deltaX = 0) => {
    // Observe the actual browser wheel event after the runtime handler, without waiting
    // for a delayed navigation or changing the runtime's clock/navigation functions.
    const observed = page.evaluate(() => new Promise(resolve => document.addEventListener('wheel', () => resolve(window.moexDeck.index), { once: true })));
    await page.mouse.wheel(deltaX, deltaY);
    assert.equal(await observed, expected);
  };
  await wheel(100, 1);
  await page.clock.fastForward(10);
  await wheel(100, 1); // Duplicate events in one burst do not skip through the deck.
  await page.clock.fastForward(110);
  await wheel(100, 2); // A new detent responds well before the former 550 ms lock.
  await page.clock.fastForward(120);
  await wheel(100, 3);
  await wheel(-100, 2); // Reversing direction has no lockout.
  await wheel(100, 3);
  await page.clock.fastForward(120);
  await wheel(0, 3, 100); // Horizontal scroll does not navigate vertical slides.
  await wheel(5, 3); // Ignore small wheel jitter.
  await page.keyboard.down('Control');
  await wheel(100, 3);
  await page.keyboard.up('Control');
  await page.locator('.slide.is-active input').focus();
  assert.equal(await page.locator('.slide.is-active input').evaluate(input => {
    input.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
    return window.moexDeck.index;
  }), 3);
  await page.locator('.slide.is-active input').blur();
  assert.equal(await page.evaluate(() => {
    document.dispatchEvent(new WheelEvent('wheel', { deltaY: 3, deltaMode: 1, bubbles: true, cancelable: true }));
    return window.moexDeck.index;
  }), 4); // Line-mode wheels must not disappear below a pixel-only threshold.
  await page.clock.fastForward(120);
  assert.equal(await page.evaluate(() => {
    document.dispatchEvent(new WheelEvent('wheel', { deltaY: 1, deltaMode: 2, bubbles: true, cancelable: true }));
    return window.moexDeck.index;
  }), 5);
});

test('standalone CSP prevents scripts from accidentally contacting the network', { skip: !hasRuntime, timeout: 30000 }, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'moex-runtime-'));
  t.after(async () => {
    assert.ok(directory.startsWith(path.join(os.tmpdir(), 'moex-runtime-')));
    await rm(directory, { recursive: true, force: true });
  });
  const input = path.join(directory, 'input.html');
  const output = path.join(directory, 'standalone.html');
  await writeFile(input, '<!doctype html><html><head><title>CSP</title></head><body><script>fetch("https://example.com/accidental").then(() => window.fetchResult="loaded", () => window.fetchResult="blocked");</script></body></html>');
  await buildStandalone(input, output);
  const browser = await launchBrowser(await loadBrowserRuntime(runtime));
  t.after(() => browser.close());
  const page = await browser.newPage();
  let requests = 0;
  await page.route('https://**/*', route => { requests++; return route.abort(); });
  await page.goto(pathToFileURL(output).href);
  await page.waitForFunction(() => window.fetchResult !== undefined);
  assert.equal(await page.evaluate(() => window.fetchResult), 'blocked');
  assert.equal(requests, 0);
});
