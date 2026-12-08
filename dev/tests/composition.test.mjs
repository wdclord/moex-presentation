import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, access, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, basename, sep } from 'node:path';
import { analyzeComposition, findSplitPassages, compareWithBaseline } from '../../skills/moex-presentation/scripts/lib/composition.mjs';
import { parseArgs, verifyDeck } from '../../skills/moex-presentation/scripts/verify.mjs';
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

const frame = (x, y, w, h, extra = {}) => ({ kind: 'light', x, y, w, h, share: w * h, parent: -1, top: true, fill: .7, text: 'Block', ...extra });
const run = (text, extra = {}) => ({ text, size: 28, bold: false, colour: 'rgb(51, 55, 59)', x: .1, y: .3, w: .3, h: .04, surface: -1, heading: false, ...extra });
const slide = (extra = {}) => ({ heading: 'Title', field: 'light', logo: false, surfaces: [], runs: [run('Title', { heading: true, size: 56 })], ...extra });
const kinds = (result) => result.observations.map((item) => item.kind);

test('a deck of framed walls, repeated strips and one silhouette is described, an open deck is not', () => {
  const cards = () => [frame(.04, .15, .3, .65), frame(.35, .15, .3, .65), frame(.66, .15, .3, .65, { kind: 'red', text: 'Main step' }), frame(.04, .83, .92, .08, { text: 'Takeaway' })];
  const wall = analyzeComposition([slide({ surfaces: cards() }), slide({ surfaces: cards() }), slide({ surfaces: cards() }), slide({ surfaces: cards() })]);
  assert.deepEqual(kinds(wall).sort(), ['accent-meaning', 'frame-wall', 'repeated-strip', 'shared-silhouette']);
  assert.match(wall.observations.find((item) => item.kind === 'shared-silhouette').message, /Slides 1, 2, 3, 4/);
  assert.equal(wall.accents.length, 4);

  const open = analyzeComposition([
    slide(),
    slide({ surfaces: [frame(.04, .15, .6, .7, { kind: 'red', text: 'Proposal' }), frame(.66, .15, .3, .2)] }),
    slide({ surfaces: [frame(.04, .2, .92, .5)] }),
    slide({ surfaces: [frame(.5, .15, .46, .3), frame(.5, .5, .46, .3)] }),
  ]);
  assert.deepEqual(kinds(open), []);
});

test('large empty surfaces and competing red accents are located on their slide', () => {
  const result = analyzeComposition([slide({ surfaces: [
    frame(.04, .15, .3, .65, { fill: .2, text: 'Volume of work' }),
    frame(.35, .15, .3, .65, { kind: 'red', text: 'Unit cost' }),
    frame(.66, .15, .3, .2, { kind: 'red', text: 'Warning' }),
    frame(.66, .4, .1, .1, { fill: .1 }),
    frame(.8, .4, .16, .02, { kind: 'red', text: '', share: .0032 }),
  ] })]);
  const hollow = result.observations.find((item) => item.kind === 'hollow-surface');
  assert.equal(hollow.slide, 1);
  assert.match(hollow.message, /20% of «Volume of work»/);
  assert.doesNotMatch(hollow.message, /10%/, 'small surfaces are not judged');
  assert.match(result.observations.find((item) => item.kind === 'several-accents').message, /2 separate surfaces/);
  assert.equal(result.accents.length, 2, 'a red rule without text is not an accent');
});

test('text wider than its own block is reported', () => {
  const result = analyzeComposition([slide({ surfaces: [frame(.04, .15, .3, .3)], runs: [run('Unit cost', { surface: 0, spills: true }), run('fits', { surface: 0, spills: false })] })]);
  const spill = result.observations.find((item) => item.kind === 'text-spills');
  assert.match(spill.message, /Slide 1: text runs past the edge of its own block — «Unit cost»\./);
});

test('a source phrase cut by styling is reported; author breaks, numerals and inline emphasis are not', () => {
  const lead = { colour: 'rgb(51, 55, 59)', size: 28, bold: true };
  const tail = { colour: 'rgb(98, 103, 107)', size: 24 };
  const slides = [slide({ runs: [
    run('Agents now create', lead), run('part of the test cases', tail),
    run('Self-healing:', lead), run('first automatic repairs', tail),
    run('3 people', { size: 88 }), run('in every quarter of the year', tail),
    run('Knowledge base', lead), run('for the analysts', tail),
    run('The same', { bold: true }), run('style in bold only', {}),
  ] })];
  const source = '- Agents now create part of the test cases\n- Self-healing: first automatic repairs\n- 3 people in every quarter of the year\n- **Knowledge base** for the analysts\n- The same style in bold only\n';
  const found = findSplitPassages(source, slides);
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, 'split-phrase');
  assert.match(found[0].message, /«Agents now create part of the test cases» is cut by styling after «Agents now create»/);
});

test('baseline comparison reports order, title, missing text, re-ranking and a condition taken from its block', () => {
  const block = [frame(.6, .2, .3, .5)];
  const previous = [
    slide({ heading: 'Cost dashboard', logo: true, runs: [run('Cost dashboard', { heading: true, size: 60 }), run('What does quality cost?', { size: 30 }), run('Internal footer')] }),
    slide({ heading: 'Model', logo: true, runs: [run('Model', { heading: true, size: 60 }), run('Internal footer'), run('Coordinators stay in their teams', { size: 30 })] }),
    slide({ heading: 'Effect', logo: true, surfaces: block, runs: [
      run('Effect', { heading: true, size: 60 }), run('Internal footer'),
      run('People decide; the assistant only prepares drafts', { size: 40 }),
      run('We rely on existing practice', { size: 18 }),
      run('The change worked', { surface: 0, size: 30 }), run('Next period result', { surface: 0, size: 30 }),
      run('Defects and lead time did not get worse.', { surface: 0, size: 20 }),
    ] }),
    slide({ heading: 'Market', logo: true, runs: [run('Market', { heading: true, size: 60 }), run('Internal footer'), run('Banks already centralise quality', { size: 30 })] }),
  ];
  const current = [
    slide({ heading: 'What does quality cost?', logo: true, runs: [run('What does quality cost?', { heading: true, size: 56 }), run('Cost dashboard', { size: 24 })] }),
    slide({ heading: 'Market', runs: [run('Market', { heading: true, size: 56 }), run('Banks already centralise quality', { size: 32 })] }),
    slide({ heading: 'Model', runs: [run('Model', { heading: true, size: 56 }), run('Coordinators stay in their teams', { size: 32 })] }),
    slide({ heading: 'Effect', surfaces: [frame(.6, .2, .3, .5), frame(.04, .83, .92, .08), frame(.04, .2, .5, .5, { kind: 'red' })], runs: [
      run('Effect', { heading: true, size: 56 }),
      run('People decide; the assistant only prepares drafts', { size: 32 }),
      run('We rely on existing practice', { size: 64, surface: 2 }),
      run('The change worked', { surface: 0, size: 32 }), run('Next period result', { surface: 0, size: 32 }),
      run('Defects and lead time', { surface: 1, size: 32 }), run('did not get worse.', { surface: 1, size: 32 }),
    ] }),
  ];
  const result = compareWithBaseline(previous, current);
  const message = (kind) => result.observations.filter((item) => item.kind === kind).map((item) => item.message).join('\n');
  assert.deepEqual(result.pairs, [{ current: 1, baseline: 1 }, { current: 2, baseline: 4 }, { current: 3, baseline: 2 }, { current: 4, baseline: 3 }]);
  assert.match(message('order-changed'), /slide 2 was 4/);
  assert.match(message('title-changed'), /Slide 1: the title was «Cost dashboard», now «What does quality cost\?»; the former title remains/);
  assert.match(message('text-missing'), /«Internal footer» was on 4 slides/);
  assert.match(message('rank-changed'), /Slide 4: .*«We rely on existing practice» \(now on red\) outranks «People decide/);
  assert.match(message('left-its-group'), /Slide 4: «Defects and lead time did not get worse\.» stood in one block with/);
  assert.match(message('logo-removed'), /on 4 slides of the previous version and is on 1 now/);
  assert.deepEqual(compareWithBaseline(previous, previous).observations, [], 'an unchanged deck has nothing to report');
});

test('a deck-wide change of type scale is not reported as re-ranking', () => {
  const previous = [slide({ runs: [run('Title', { heading: true, size: 50 }), run('Leading statement of the slide', { size: 18 }), run('Supporting explanation text', { size: 13 })] })];
  const current = [slide({ runs: [run('Title', { heading: true, size: 56 }), run('Leading statement of the slide', { size: 48 }), run('Supporting explanation text', { size: 28 })] })];
  assert.deepEqual(compareWithBaseline(previous, current).observations, []);
});

test('a logo and a line above the title on content slides, and crowded type sizes, are reported', () => {
  const header = (text) => run(text, { size: 22, y: .05, h: .03 });
  const title = run('Title', { heading: true, size: 56, y: .12, h: .06 });
  const find = (result, kind) => result.observations.find((item) => item.kind === kind);
  const furnished = analyzeComposition([
    slide({ logo: true }),
    slide({ logo: true, runs: [header('Testing metrics · UAT'), title] }),
    slide({ logo: true, runs: [header('Testing metrics · Prod'), title] }),
    slide({ logo: true, runs: [header('Testing metrics · Cost'), title] }),
    slide({ logo: true }),
  ]);
  assert.match(find(furnished, 'repeated-logo').message, /on 3 content slides \(2, 3, 4\)/);
  assert.match(find(furnished, 'running-header').message, /3 of 5 slides carry a line above the title \(2 «Testing metrics · UAT»/);

  // The same small picture on slide after slide counts even when nothing calls it a logo.
  const mark = { key: '4096:17', share: .01 };
  const unnamed = analyzeComposition([slide({ pictures: [mark] }), slide({ pictures: [mark] }), slide({ pictures: [mark] }), slide({ pictures: [mark, { key: '9000:5', share: .3 }] }), slide()]);
  assert.match(find(unnamed, 'repeated-logo').message, /on 3 content slides \(2, 3, 4\)/);

  const clean = analyzeComposition([
    slide({ logo: true }),
    slide({ runs: [title, run('Subtitle under the title', { size: 32, y: .2 })] }),
    slide({ pictures: [{ key: '9000:5', share: .3 }] }),
    slide({ runs: [header('A single kicker'), title] }),
    slide({ logo: true }),
  ]);
  assert.deepEqual(kinds(clean), [], 'a logo on the cover and the closing slide, one kicker and a large picture are not furniture');

  const sized = (sizes) => analyzeComposition([slide({ runs: sizes.map((size, index) => run(`Text ${index}`, { size, heading: size === 56 })) })]);
  assert.match(find(sized([24, 25, 26, 40, 56]), 'type-scale').message, /24 · 25 · 26 px/);
  assert.deepEqual(kinds(sized([24, 28, 32, 36, 40, 48, 56, 64, 72, 88, 96, 120, 160, 200, 240, 280])), [], 'the frame system scale has clear steps');
});

test('the baseline option is parsed like the other paths',() => {
  assert.equal(parseArgs(['deck.html', '--out', 'render', '--baseline', 'previous deck.html']).baseline, 'previous deck.html');
  assert.throws(() => parseArgs(['deck.html', '--out', 'render', '--baseline']), /Missing value/);
});

const navigation = (active) => `<script>const slides=[...document.querySelectorAll('.slide')];let index=0;function go(n){index=Math.max(0,Math.min(slides.length-1,n));slides.forEach((s,i)=>s.classList.toggle('${active}',i===index));}addEventListener('keydown',e=>{if(e.key==='Home')go(0);if(e.key==='End')go(slides.length-1);if(e.key==='ArrowRight')go(index+1);if(e.key==='ArrowLeft')go(index-1);});const nav=document.createElement('nav');nav.style='position:fixed;bottom:0;left:0;right:0;display:flex;z-index:99';slides.forEach((s,i)=>{const b=document.createElement('button');b.className='deck-progress-segment';b.textContent=String(i+1);b.onclick=()=>go(i);nav.append(b);});document.body.append(nav);addEventListener('wheel',e=>go(index+Math.sign(e.deltaY)));function fit(){document.documentElement.style.setProperty('--fit',Math.min(innerWidth/1920,innerHeight/1080));}addEventListener('resize',fit);fit();go(0);document.documentElement.dataset.deckReady='true';</script>`;
const page = (active, slides, extraCss = '') => `<!doctype html><html><meta charset="utf-8"><title>Fixture</title><style>*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}.deck{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(var(--fit,1));transform-origin:center}.deck,.slide{width:1920px;height:1080px}.slide{position:absolute;inset:0;display:none;padding:70px 80px;background:#f2f2f2;font:28px Arial;color:#33373b}.slide.${active}{display:block}h2{font:600 56px Arial;margin:0 0 30px}.row{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;height:700px}.frame{background:#fff;border-radius:32px;padding:40px;min-width:0}.red{background:#ff0508;color:#fff}.strip{margin-top:24px;background:#f3ebdd;border-radius:32px;padding:20px 40px}.lead{font-weight:600}.tail{display:block;color:#62676b;font-size:24px}${extraCss}</style><body><main class="deck">${slides.join('')}</main>${navigation(active)}</body></html>`;

test('verification prints composition observations and pairs the deck with an older-runtime baseline without failing', { skip: !hasRuntime }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'moex-composition-'));
  t.after(() => removeTestDirectory(directory));
  const wall = (title, extra = '', first = 'First') => `<section class="slide"><h2>${title}</h2><div class="row"><div class="frame">${first}</div><div class="frame">Second</div><div class="frame red">Third</div></div><p class="strip">Conclusion of the slide ${extra}</p></section>`;
  const deck = join(directory, 'deck.html');
  await writeFile(deck, page('is-active', [
    wall('Second topic'),
    wall('First topic', '<span class="lead">Agents now create</span><span class="tail">part of the test cases</span>'),
    wall('Third topic'),
    wall('Fourth topic', '', '<span style="white-space:nowrap;font-size:110px">Unit cost of work</span>'),
  ]));
  const previous = join(directory, 'previous.html');
  await writeFile(previous, page('active', ['First topic', 'Second topic', 'Third topic', 'Fourth topic'].map((title) => `<section class="slide"><h2>${title}</h2><p>First</p><p>Second</p><p>Third</p><p>Conclusion of the slide</p><p>Company footer line</p></section>`)));
  const source = join(directory, 'approved.md');
  await writeFile(source, 'Agents now create part of the test cases\n');
  const out = join(directory, 'render');
  const report = await verifyDeck({ deck, out, browserRuntime: runtime, source, baseline: previous });
  assert.equal(report.technicalStatus, 'passed', report.errors.join('\n'));
  const seen = new Set([...report.composition.observations, ...report.baselineComparison.observations].map((item) => item.kind));
  for (const kind of ['frame-wall', 'repeated-strip', 'shared-silhouette', 'hollow-surface', 'accent-meaning', 'split-phrase', 'text-spills', 'order-changed', 'text-missing']) assert.ok(seen.has(kind), `expected ${kind}; saw ${[...seen].join(', ')}`);
  assert.deepEqual(report.baselineComparison.errors, []);
  assert.equal(report.baselineComparison.pairs.find((pair) => pair.current === 1).baseline, 2);
  assert.ok(report.warnings.some((warning) => warning.includes('composition observations')));
  for (const name of ['baseline/slide-01.png', 'baseline/slide-04.png', 'comparison.png', 'comparison.html']) await access(join(out, name));
  assert.match(await readFile(join(out, 'comparison.html'), 'utf8'), /Previous · 2/);
});

test('verification output cannot overwrite the baseline deck', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'moex-baseline-collision-'));
  t.after(() => removeTestDirectory(directory));
  const deck = join(directory, 'deck.html');
  const previous = join(directory, 'comparison.html');
  await writeFile(deck, page('is-active', ['<section class="slide"><h2>One</h2></section>']));
  await writeFile(previous, 'previous version');
  await assert.rejects(verifyDeck({ deck, out: directory, baseline: previous }), /would overwrite an input/);
  assert.equal(await readFile(previous, 'utf8'), 'previous version');
});
