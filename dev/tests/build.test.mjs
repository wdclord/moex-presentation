import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, rm, link } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildStandalone, bundleHtml, escapeHtml, STANDALONE_POLICY } from '../../skills/moex-presentation/scripts/lib/standalone.mjs';

const root = fileURLToPath(new URL('../../skills/moex-presentation/', import.meta.url));
const html = content => `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Проверка</title></head><body><main class="deck"><section class="slide">${content}</section></main></body></html>`;
async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'moex-build-'));
  t.after(async () => {
    assert.ok(directory.startsWith(path.join(os.tmpdir(), 'moex-build-')));
    await rm(directory, { recursive: true, force: true });
  });
  const put = async (name, content) => {
    const filename = path.join(directory, name);
    await mkdir(path.dirname(filename), { recursive: true });
    await writeFile(filename, content);
    return filename;
  };
  return { directory, put };
}

test('bundles local CSS imports, font, image and script without changing authored content', async t => {
  const { directory, put } = await fixture(t);
  await put('styles/deck.css', '@import "theme/brand.css"; .slide { background: url("../images/a.svg"); }');
  await put('styles/theme/brand.css', '@font-face {font-family: Demo;src:url("../../font.woff2")}');
  await put('font.woff2', Buffer.from([1, 2, 3, 4]));
  await put('images/a.svg', '<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="5"/></svg>');
  await put('run.js', 'window.example = "source < 5";');
  const input = await put('work.html', html('<h1>Утверждённый текст — 14 / Q3</h1><svg viewBox="0 0 10 10"><path style="fill:url(#paint)"/></svg><img src="images/a.svg"><script src="run.js"></script>').replace('</head>', '<link rel="stylesheet" href="styles/deck.css"></head>'));
  const output = path.join(directory, 'dist', 'deck.html');
  const result = await buildStandalone(input, output);
  const built = await readFile(output, 'utf8');
  assert.match(built, /Утверждённый текст — 14 \/ Q3/);
  assert.match(built, /viewBox="0 0 10 10"/);
  assert.match(built, /data:font\/woff2;base64,AQIDBA==/);
  assert.match(built, /data:image\/svg\+xml;base64,/);
  assert.match(built, /window.example = "source < 5"/);
  assert.match(built, /fill:url\(&quot;#paint&quot;\)/);
  assert.ok(built.includes(escapeHtml(STANDALONE_POLICY)));
  assert.equal(result.resources.length, 6);
  assert.equal(await readFile(input, 'utf8'), html('<h1>Утверждённый текст — 14 / Q3</h1><svg viewBox="0 0 10 10"><path style="fill:url(#paint)"/></svg><img src="images/a.svg"><script src="run.js"></script>').replace('</head>', '<link rel="stylesheet" href="styles/deck.css"></head>'));
});

test('does not overwrite source or existing output without explicit force', async t => {
  const { directory, put } = await fixture(t);
  const input = await put('work.html', html('<h1>Original</h1>'));
  const output = await put('existing.html', 'Keep');
  await assert.rejects(buildStandalone(input, input, { force: true }), /differ from the editable source/);
  const alias = path.join(directory, 'alias.html');
  await link(input, alias);
  await assert.rejects(buildStandalone(input, alias, { force: true }), /differ from the editable source/);
  await assert.rejects(buildStandalone(input, output), /EEXIST/);
  assert.equal(await readFile(output, 'utf8'), 'Keep');
  await buildStandalone(input, output, { force: true });
  assert.match(await readFile(output, 'utf8'), /Original/);
  assert.equal(path.dirname(output), directory);
});

test('forced build preserves referenced resources and their hard-link aliases', async t => {
  const { directory, put } = await fixture(t);
  const css = await put('theme.css', '.slide { color: red; }');
  const script = await put('deck.js', 'window.ready = true;');
  const image = await put('mark.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const input = await put('work.html', html('<img src="mark.svg"><script src="deck.js"></script>').replace('</head>', '<link rel="stylesheet" href="theme.css"></head>'));
  for (const resource of [css, script, image]) {
    const original = await readFile(resource);
    await assert.rejects(buildStandalone(input, resource, { force: true }), /referenced resources/);
    const alias = path.join(directory, `${path.basename(resource)}-alias.html`);
    await link(resource, alias);
    await assert.rejects(buildStandalone(input, alias, { force: true }), /referenced resources/);
    assert.deepEqual(await readFile(resource), original);
    assert.deepEqual(await readFile(alias), original);
  }
});

test('rejects remote fetches across resource mechanisms', async t => {
  const { put } = await fixture(t);
  const cases = [
    '<img src="https://example.com/image.png">',
    '<img src="//example.com/image.png">',
    '<script src="https://example.com/code.js"></script>',
    '<style>@import "https://example.com/style.css";</style>',
    '<style>.x{background:url(https://example.com/image.png)}</style>',
    '<style>.x{background:url(\\68 ttps://example.com/image.png)}</style>',
    '<link rel="stylesheet" href="https://example.com/style.css">',
    '<img src="h&#x74;tps://example.com/image.png">'
  ];
  for (const [index, markup] of cases.entries()) {
    const input = await put(`remote-${index}.html`, html(markup));
    await assert.rejects(bundleHtml(input), /(?:External|Network) resource/, markup);
  }
});

test('rejects executable attributes, ambiguous attributes and active containers', async t => {
  const { put } = await fixture(t);
  const cases = [
    '<img src="data:image/png;base64,AAAA" onerror="alert(1)">',
    '<svg onload="alert(1)"></svg>',
    '<a href="java&#x73;cript:alert(1)">Click</a>',
    '<a href="java&#115cript:alert(1)">Click</a>',
    '<a href="java&#x09;script:alert(1)">Click</a>',
    '<img src="one.png" SRC="two.png">',
    '<iframe srcdoc="hello"></iframe>',
    '<base href="https://example.com/">',
    '<meta http-equiv="refresh" content="0;url=https://example.com">',
    '<object data="remote.html"></object>',
    '<a href="data:text/html,hello">Click</a>'
  ];
  for (const [index, markup] of cases.entries()) {
    const input = await put(`active-${index}.html`, html(markup));
    await assert.rejects(bundleHtml(input), /(?:Unsupported|Executable|Duplicate|Data URL)/, markup);
  }
});

test('quotes CSS media attributes safely and escapes a local script end-tag', async t => {
  const { put } = await fixture(t);
  await put('theme.css', '.slide {color:red}');
  await put('script.js', 'window.literal = "</script><img onerror=alert(1)>";');
  const input = await put('work.html', html('<link rel="stylesheet" href="theme.css" media="screen&quot; onload=&quot;alert(1)"><script src="script.js"></script>'));
  const result = await bundleHtml(input);
  assert.match(result.html, /media="screen&quot; onload=&quot;alert\(1\)"/);
  assert.match(result.html, /window.literal = "<\\\/script><img onerror=alert\(1\)>"/);
});

test('rejects cyclic CSS imports and keeps input/output unchanged on failure', async t => {
  const { put } = await fixture(t);
  await put('a.css', '@import "b.css";');
  await put('b.css', '@import "a.css";');
  const input = await put('work.html', html('<link rel="stylesheet" href="a.css">'));
  const output = await put('existing.html', 'Keep');
  await assert.rejects(buildStandalone(input, output, { force: true }), /Circular CSS import/);
  assert.equal(await readFile(output, 'utf8'), 'Keep');
});

test('creates only empty editable canvases, escapes the title and refuses replacement', async t => {
  const { directory } = await fixture(t);
  const filename = path.join(directory, 'author.html');
  const command = path.join(root, 'scripts/new-deck.mjs');
  const args = [command, '--out', filename, '--slides', '3', '--title', 'Название "</title><img onerror=1>"'];
  execFileSync(process.execPath, args);
  const source = await readFile(filename, 'utf8');
  assert.equal((source.match(/<section class="slide"/g) || []).length, 3);
  assert.match(source, /&lt;\/title&gt;&lt;img onerror=1&gt;/);
  assert.doesNotMatch(source, /<(?:h1|h2|h3|p|article|img)\b/);
  assert.throws(() => execFileSync(process.execPath, args, { stdio: 'pipe' }), /Command failed/);
  const result = await bundleHtml(filename);
  assert.match(result.html, /data:font\/woff2;base64,/);
  assert.match(result.html, /data-deck-ready/);
});

test('a new deck links the frame stylesheet after the base one; --plain leaves it out', async t => {
  const { directory } = await fixture(t);
  const filename = path.join(directory, 'framed.html');
  execFileSync(process.execPath, [path.join(root, 'scripts/new-deck.mjs'), '--out', filename, '--slides', '2', '--title', 'Рамки']);
  const source = await readFile(filename, 'utf8');
  assert.ok(source.indexOf('deck.css') > 0 && source.indexOf('deck.css') < source.indexOf('frames.css'));
  const explicit = path.join(directory, 'explicit.html');
  execFileSync(process.execPath, [path.join(root, 'scripts/new-deck.mjs'), '--frames', '--out', explicit, '--slides', '2', '--title', 'Рамки']);
  assert.equal(await readFile(explicit, 'utf8'), source, 'the former --frames flag is still accepted and changes nothing');
  const plain = path.join(directory, 'plain.html');
  execFileSync(process.execPath, [path.join(root, 'scripts/new-deck.mjs'), '--plain', '--out', plain, '--slides', '2', '--title', 'Рамки']);
  assert.doesNotMatch(await readFile(plain, 'utf8'), /frames\.css/);
  const result = await bundleHtml(filename);
  assert.match(result.html, /\.frame\{/);
  assert.match(result.html, /--deck-max-width/);
});
