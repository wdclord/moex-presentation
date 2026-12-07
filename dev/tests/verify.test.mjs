import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, access, rm, mkdir, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, basename, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectStaticHtml, compareSource, parseArgs, verifyDeck, capture } from '../../skills/moex-presentation/scripts/verify.mjs';
import { findBrowserRuntime } from '../../skills/moex-presentation/scripts/lib/browser.mjs';

const runtime = await findBrowserRuntime().catch(() => null);
const hasRuntime = Boolean(runtime);
if (!hasRuntime && (/^(1|true)$/i.test(process.env.CI || '') || process.env.MOEX_REQUIRE_BROWSER === '1')) {
  throw new Error('Browser tests are required but no Playwright package was found. Set MOEX_BROWSER_RUNTIME to the installed package.');
}
async function removeTestDirectory(directory) {
  const target = resolve(directory);
  if (!target.startsWith(resolve(tmpdir()) + sep) || !basename(target).startsWith('moex-')) throw new Error('Unexpected test cleanup path.');
  await rm(target, { recursive: true, force: true });
}
const fixtureRuntime = `<script>const slides=[...document.querySelectorAll('.slide')];let index=0;function go(n){index=Math.max(0,Math.min(slides.length-1,n));slides.forEach((s,i)=>{s.classList.toggle('is-active',i===index);s.setAttribute('aria-hidden',String(i!==index));});}addEventListener('keydown',e=>{if(e.key==='Home')go(0);if(e.key==='End')go(slides.length-1);if(e.key==='ArrowRight')go(index+1);if(e.key==='ArrowLeft')go(index-1);});const nav=document.createElement('nav');nav.style='position:fixed;bottom:0;left:0;right:0;display:flex;z-index:99';slides.forEach((s,i)=>{const b=document.createElement('button');b.className='deck-progress-segment';b.textContent=String(i+1);b.onclick=()=>go(i);nav.append(b);});document.body.append(nav);addEventListener('wheel',e=>go(index+Math.sign(e.deltaY)));function fit(){document.documentElement.style.setProperty('--fit',Math.min(innerWidth/1920,innerHeight/1080));}addEventListener('resize',fit);fit();go(0);document.documentElement.dataset.deckReady='true';</script>`;
function fixture({ broken = false, overflow = false, outside = false, crash = false, resource = false } = {}) {
  return `<!doctype html><html><meta charset="utf-8"><title>Custom composition</title><style>*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}.deck{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(var(--fit,1));transform-origin:center}.deck,.slide{width:1920px;height:1080px}.slide{position:absolute;inset:0;display:none;padding:80px;background:#fff}.slide.is-active{display:block}h1{font:72px Arial;margin:0 0 70px}.branches{display:grid;grid-template-columns:1fr 1fr;gap:70px;font:38px Arial}.group{padding:40px;background:#eee}svg{width:100%;height:150px}.clipped{height:24px;overflow:hidden;font:60px Arial}</style>${resource ? '<link rel="stylesheet" href="missing.css">' : ''}<body><main class="deck"><section class="slide" data-title="A clear comparison"><h1>Different causes need different decisions</h1><div class="branches"><div class="group">Higher volume<svg viewBox="0 0 500 150"><path d="M20 120L220 30L470 30" fill="none" stroke="red" stroke-width="8"/><text x="220" y="95" font-size="28">Volume</text></svg></div><div class="group">More rework<svg viewBox="0 0 500 150"><path d="M20 120L220 30L470 120" fill="none" stroke="black" stroke-width="8"/></svg></div></div>${overflow ? '<p class="clipped">This important conclusion is clipped.</p>' : '<p style="font:38px Arial">Compare the cost and the amount of work.</p>'}</section><section class="slide" data-title="Next decision"><h1>Check the source of the change</h1><p style="font:48px Arial;max-width:1100px">The same total can describe very different situations.</p>${outside ? '<p style="position:absolute;left:2000px">Outside canvas text</p>' : ''}</section></main>${crash ? '<script>throw new Error("runtime crash fixture");</script>' : ''}${broken ? '<script>document.querySelector(".slide").classList.add("is-active");document.documentElement.dataset.deckReady="true";</script>' : fixtureRuntime}</body></html>`;
}

test('argument values remain literal and are not interpreted as shell code', () => {
  const value = 'deck $(touch sentinel) & literal.html';
  assert.equal(parseArgs([value, '--out', 'a b', '--browser-runtime', 'c d']).deck, value);
  assert.throws(() => parseArgs(['deck.html', '--out', '--source', 'source.md']), /Missing value/);
  assert.throws(() => parseArgs(['deck.html', '--out', 'a', '--out', 'b']), /Duplicate/);
  assert.deepEqual(parseArgs(['deck.html', '--out', 'render', '--window', '1440x900']).browserWindow, { width: 1440, height: 900 });
  for (const window of ['1440', '1440x0', '0x900', '-1x900', '1.5x900', '1440x900px', '9000x900']) {
    assert.throws(() => parseArgs(['deck.html', '--out', 'render', '--window', window]), /Browser window/);
  }
});

test('a missing approved source fails before browser discovery and rendering', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'moex-source-preflight-'));
  t.after(() => removeTestDirectory(directory));
  const deck = join(directory, 'deck.html');
  const source = join(directory, 'missing-approved.md');
  await writeFile(deck, fixture());
  const report = await verifyDeck({ deck, source, out: join(directory, 'render'), browserRuntime: join(directory, 'missing-runtime') });
  assert.equal(report.technicalStatus, 'failed');
  assert.ok(report.errors.some(error => error.includes('missing-approved.md')));
  assert.ok(report.errors.every(error => !error.includes('missing-runtime')));
  assert.deepEqual(report.slides, []);
  await assert.rejects(access(join(directory, 'render', 'slide-01.png')));
});

test('static checks reject fragments but accept complete free-authored slides', () => {
  assert.equal(inspectStaticHtml(fixture()).errors.length, 0);
  assert.equal(inspectStaticHtml(fixture()).sections, 2);
  assert.ok(inspectStaticHtml('<h1>Text only</h1>').errors.length);
  assert.equal(inspectStaticHtml(fixture().replaceAll('class="slide"', 'class=slide')).sections, 2);
  assert.equal(inspectStaticHtml(fixture().replaceAll('class="slide"', 'class="custom\nslide"')).sections, 2);
  assert.equal(inspectStaticHtml(fixture().replaceAll('class="slide"', 'data-class="slide"')).sections, 0);
});

test('verification cannot overwrite its deck, approved source or a hard-link alias', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'moex-collision-'));
  t.after(async () => {
    assert.ok(directory.startsWith(join(tmpdir(), 'moex-collision-')));
    await rm(directory, { recursive: true, force: true });
  });
  const deck = join(directory, 'contact-sheet.html');
  const content = fixture();
  await writeFile(deck, content);
  await assert.rejects(verifyDeck({ deck, out: directory }), /would overwrite an input/);
  assert.equal(await readFile(deck, 'utf8'), content);
  const source = join(directory, 'report.json');
  await writeFile(source, 'Approved source');
  const safeDeck = join(directory, 'deck.html');
  await writeFile(safeDeck, content);
  await assert.rejects(verifyDeck({ deck: safeDeck, source, out: directory }), /would overwrite an input/);
  assert.equal(await readFile(source, 'utf8'), 'Approved source');
  const rendered = join(directory, 'render');
  await mkdir(rendered);
  await link(safeDeck, join(rendered, 'contact-sheet.html'));
  await assert.rejects(verifyDeck({ deck: safeDeck, out: rendered }), /would overwrite an input/);
  assert.equal(await readFile(safeDeck, 'utf8'), content);
});

test('source comparison flags omissions without modifying source or claiming semantic correctness', () => {
  const source = '# Decision\n\n**A complete approved sentence remains here.**\n\nAnother important approved sentence is absent.';
  const comparison = compareSource(source, 'Decision A complete approved sentence remains here.');
  assert.equal(comparison.status, 'review-needed');
  assert.deepEqual(comparison.unmatchedPassages, ['Another important approved sentence is absent.']);
  assert.ok(source.includes('**A complete'));
});

test('browser verification checks custom compositions, clipping, missing resources and keyboard failures', { skip: !hasRuntime, timeout: 90000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'moex-verify-'));
  t.after(() => removeTestDirectory(directory));
  for (const [name, options] of [['valid', {}], ['clipped', { overflow: true }], ['resource', { resource: true }], ['outside', { outside: true }], ['crash', { crash: true }], ['broken', { broken: true }]]) {
    await t.test(name, async () => {
      const deck = join(directory, `${name} & literal.html`);
      await writeFile(deck, fixture(options));
      const report = await verifyDeck({ deck, out: join(directory, name), browserRuntime: runtime, readyTimeoutMs: 300, navigationTimeoutMs: 150 });
      if (name === 'valid') {
        assert.equal(report.technicalStatus, 'passed', report.errors.join('\n'));
        assert.equal(report.slides.length, 2);
        assert.ok(report.navigation.every((entry) => entry.passed));
        assert.deepEqual(report.browserWindow.viewport, { width: 1600, height: 768 });
        assert.equal(report.browserWindow.slides.length, 2);
        assert.ok(report.browserWindow.slides.every((slide) => slide.errors.length === 0 && slide.textIssues.length === 0));
        assert.deepEqual(report.browserWindow.slides[0].dimensions, { width: 1365, height: 768 });
        for (const file of ['slide-01.png', 'slide-02.png', 'browser-window/slide-01.png', 'browser-window/slide-02.png', 'contact-sheet.png', 'contact-sheet.html', 'report.json']) await access(join(directory, name, file));
        const windowPng = await readFile(join(directory, name, 'browser-window/slide-02.png'));
        assert.equal(windowPng.readUInt32BE(16), 1600);
        assert.equal(windowPng.readUInt32BE(20), 768);
        const fullPng = await readFile(join(directory, name, 'slide-02.png'));
        assert.equal(fullPng.readUInt32BE(16), 1920);
        assert.equal(fullPng.readUInt32BE(20), 1080);
        assert.equal(JSON.parse(await readFile(join(directory, name, 'report.json'), 'utf8')).visualQuality, 'requires inspection of every screenshot');
      } else {
        assert.equal(report.technicalStatus, 'failed');
        if (name === 'clipped') assert.ok(report.slides[0].textIssues.some((issue) => issue.reason.includes('clipped')));
        if (name === 'resource') assert.ok(report.errors.some((error) => error.includes('missing.css')));
        if (name === 'outside') assert.ok(report.slides[1].textIssues.some((issue) => issue.reason.includes('outside the slide canvas')));
        if (name === 'crash') assert.ok(report.errors.some((error) => error.includes('runtime crash fixture')));
        if (name === 'broken') assert.ok(report.navigation.some((entry) => !entry.passed));
      }
    });
  }
});

test('ordinary desktop checks reject missing resize, stretched fit and later-slide clipping that full-size checks miss', { skip: !hasRuntime, timeout: 60000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'moex-window-'));
  t.after(() => removeTestDirectory(directory));
  const cases = [
    ['ignored-resize', fixture().replace("addEventListener('resize',fit);", '')],
    ['width-only', fixture().replace('Math.min(innerWidth/1920,innerHeight/1080)', 'innerWidth/1920')],
    ['stretched', fixture().replace('</style>', '@media(max-width:1700px){.deck{transform:translate(-50%,-50%) scale(.8333333333,.7111111111)}}</style>')],
    ['later-clipped', fixture().replace('</style>', '@media(max-width:1700px){.slide:nth-child(2) h1{height:24px;overflow:hidden}}</style>')],
  ];
  for (const [name, html] of cases) {
    await t.test(name, async () => {
      const deck = join(directory, `${name}.html`);
      await writeFile(deck, html);
      const report = await verifyDeck({ deck, out: join(directory, name), browserRuntime: runtime });
      assert.ok(report.slides.every((slide) => slide.errors.length === 0 && slide.textIssues.length === 0), 'The full-size baseline must be valid.');
      assert.equal(report.technicalStatus, 'failed');
      assert.equal(report.browserWindow.slides.length, 2);
      if (name === 'later-clipped') assert.ok(report.browserWindow.slides[1].textIssues.some((issue) => issue.reason.includes('clipped')));
      else assert.ok(report.browserWindow.slides.some((slide) => slide.errors.some((error) => error.includes('uniform desktop fit'))));
    });
  }
});

test('browser-window screenshots cannot overwrite the approved source', { skip: !hasRuntime, timeout: 30000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'moex-window-collision-'));
  t.after(() => removeTestDirectory(directory));
  const deck = join(directory, 'deck.html');
  const out = join(directory, 'render');
  const source = join(out, 'browser-window', 'slide-01.png');
  await mkdir(join(out, 'browser-window'), { recursive: true });
  await writeFile(deck, fixture());
  await writeFile(source, 'Approved source remains unchanged.');
  const report = await verifyDeck({ deck, out, source, browserRuntime: runtime });
  assert.equal(report.technicalStatus, 'failed');
  assert.ok(report.errors.some((error) => error.includes('would overwrite an input')));
  assert.equal(await readFile(source, 'utf8'), 'Approved source remains unchanged.');
});

test('CLI accepts literal paths and verifies the requested browser window', { skip: !hasRuntime, timeout: 30000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'moex-cli-'));
  t.after(() => removeTestDirectory(directory));
  const deck = join(directory, 'deck $literal & input.html');
  await writeFile(deck, fixture());
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../skills/moex-presentation/scripts/verify.mjs', import.meta.url)), deck, '--out', join(directory, 'render space'), '--browser-runtime', runtime, '--window', '1440x900'], { encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, result.stderr);
  await access(join(directory, 'render space', 'report.json'));
  const report = JSON.parse(await readFile(join(directory, 'render space', 'report.json'), 'utf8'));
  assert.deepEqual(report.browserWindow.viewport, { width: 1440, height: 900 });
  assert.deepEqual(report.browserWindow.slides[0].dimensions, { width: 1440, height: 810 });
  const screenshot = await readFile(join(directory, 'render space', 'browser-window', 'slide-01.png'));
  assert.equal(screenshot.readUInt32BE(16), 1440);
  assert.equal(screenshot.readUInt32BE(20), 900);
});

test('a deck built with the bundled runtime passes in a window larger than the canvas and without a runtime argument', { skip: !hasRuntime, timeout: 45000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'moex-large-window-'));
  t.after(() => removeTestDirectory(directory));
  const work = join(directory, 'work.html');
  const deck = join(directory, 'deck.html');
  const script = (name) => fileURLToPath(new URL(`../../skills/moex-presentation/scripts/${name}`, import.meta.url));
  const run = (args, env = process.env) => spawnSync(process.execPath, args, { encoding: 'utf8', shell: false, env });
  assert.equal(run([script('new-deck.mjs'), '--out', work, '--slides', '3', '--title', 'Large window']).status, 0);
  await writeFile(work, (await readFile(work, 'utf8')).replace(/<!-- Author[^>]*-->/g, '<h1>Readable heading</h1>'));
  assert.equal(run([script('build.mjs'), work, '--out', deck]).status, 0);
  // The runtime is discovered from the environment or the usual places, not passed explicitly.
  const result = run([script('verify.mjs'), deck, '--out', join(directory, 'render'), '--window', '2560x1300'], { ...process.env, MOEX_BROWSER_RUNTIME: runtime });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(await readFile(join(directory, 'render', 'report.json'), 'utf8'));
  assert.equal(report.technicalStatus, 'passed');
  assert.deepEqual(report.slides[0].dimensions, { width: 1920, height: 1080 });
  // In a window the slide is not enlarged past its logical size; the verifier expects that limit.
  assert.deepEqual(report.browserWindow.slides.map((slide) => slide.dimensions), Array(3).fill({ width: 1920, height: 1080 }));
  assert.ok(report.navigation.filter((step) => step.viewport === 'browser-window').every((step) => step.passed));
});

test('one failed browser capture is retried, any other error is not', async () => {
  const fake = (errors) => {
    const page = { calls: 0, waited: 0, screenshot: async () => { const error = errors[page.calls++]; if (error) throw new Error(error); return 'image'; }, waitForTimeout: async () => { page.waited += 1; } };
    return page;
  };
  const transient = 'page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot';
  const once = fake([transient]);
  assert.equal(await capture(once, {}), 'image');
  assert.deepEqual([once.calls, once.waited], [2, 1]);
  const twice = fake([transient, transient]);
  await assert.rejects(capture(twice, {}), /Unable to capture screenshot/);
  assert.equal(twice.calls, 2);
  const other = fake(['Target page, context or browser has been closed']);
  await assert.rejects(capture(other, {}), /has been closed/);
  assert.equal(other.calls, 1);
});

test('a missing Playwright package is reported with the way to provide one', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'moex-no-runtime-'));
  t.after(() => removeTestDirectory(directory));
  await assert.rejects(findBrowserRuntime(join(directory, 'absent')), /Browser runtime does not exist/);
  const deck = join(directory, 'deck.html');
  await writeFile(deck, fixture());
  const report = await verifyDeck({ deck, out: join(directory, 'render'), browserRuntime: join(directory, 'absent') });
  assert.equal(report.technicalStatus, 'failed');
  assert.ok(report.errors.some((error) => error.includes('Browser runtime does not exist')));
});

test('source comparison includes short facts, negations, exact number boundaries and empty coverage', () => {
  const result = compareSource('Не одобрено\n\n60 млн\n\n2026\n\n20%\n\n60 млн', 'одобрено; 160 млн; 20260; 120%');
  assert.equal(result.status, 'review-needed');
  assert.equal(result.checkedPassages, 4);
  assert.equal(result.matchedPassages, 0);
  assert.equal(compareSource('Не одобрено\n\n60 млн', 'Не одобрено. 60 млн.').status, 'matched');
  assert.equal(compareSource('# \n\n---', 'Anything').status, 'unchecked');
  assert.equal(compareSource('a+b (c)', 'a+b (c)').status, 'matched');
});

test('pointer regressions fail while small text and collisions remain inspectable diagnostics', {skip: !hasRuntime, timeout: 45000}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'moex-pointer-'));
  t.after(() => removeTestDirectory(directory));
  for (const [name, html] of [
    ['no-wheel', fixture().replace("addEventListener('wheel',e=>go(index+Math.sign(e.deltaY)));", '')],
    ['no-click', fixture().replace('b.onclick=()=>go(i);', '')],
    ['readability', fixture().replace('</section>', '<p style="position:absolute;top:900px;left:80px;font:12px Arial">Small supporting text</p><p style="position:absolute;top:920px;left:80px;font:36px Arial">First overlapping text</p><p style="position:absolute;top:920px;left:80px;font:36px Arial">Second overlapping text</p></section>')]
  ]) {
    const deck = join(directory, name + '.html');
    await writeFile(deck, html);
    const report = await verifyDeck({deck, out:join(directory,name), browserRuntime:runtime, navigationTimeoutMs:150});
    if(name === 'readability') {
      assert.equal(report.technicalStatus,'passed',report.errors.join('\n'));
      assert.ok(report.slides[0].readabilityIssues.some(x=>x.reason.includes('overlap')));
      assert.ok(report.slides[0].readabilityIssues.some(x=>x.renderedFontPx < 14));
    } else {
      assert.equal(report.technicalStatus,'failed');
      assert.ok(report.navigation.some(x=>!x.passed && x.key.startsWith(name === 'no-wheel' ? 'wheel' : 'progress')));
    }
  }
});
