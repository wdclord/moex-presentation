// Composition diagnostics for the verifier. They describe what is on the canvas so
// the designer looks at the right place. They never fail a build and never produce
// a score: every observation is a question to settle on the rendered slide.

const normalizeText = (value) => value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
const squash = (value) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
const letters = (value) => (value.match(/\p{L}/gu) || []).length;
const quote = (value, max = 64) => {
  const text = normalizeText(value);
  return `«${text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text}»`;
};
const percent = (value) => `${Math.round(value * 100)}%`;

/**
 * Runs in the page. Reads the shown slide without changing it: painted surfaces,
 * text runs with their style, the heading and a logo-like mark. Tolerates decks
 * of an older runtime (`.active`), so an accepted previous version can be read too.
 */
export function inspectCompositionInBrowser() {
  const slides = [...document.querySelectorAll('section.slide')];
  const shown = (element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
  };
  const slide = slides.find((item) => item.classList.contains('is-active')) || slides.find((item) => item.classList.contains('active')) || slides.find(shown);
  if (!slide) return null;
  const box = slide.getBoundingClientRect();
  const area = box.width * box.height;
  if (!area) return null;
  const round = (value) => Math.round(value * 1000) / 1000;
  const parse = (value) => {
    const match = /^rgba?\(([^)]+)\)/.exec(value || '');
    if (!match) return null;
    const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  };
  const toneOf = (colour) => (colour.r > 190 && colour.g < 90 && colour.b < 100 ? 'red' : .2126 * colour.r + .7152 * colour.g + .0722 * colour.b < 96 ? 'dark' : 'light');
  const visible = (element) => {
    for (let parent = element; parent && parent !== slide.parentElement; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    }
    return true;
  };
  const field = parse(getComputedStyle(slide).backgroundColor);
  const fieldColour = field && field.a > .5 ? field : { r: 255, g: 255, b: 255, a: 1 };
  const behind = (element) => {
    for (let parent = element.parentElement; parent && parent !== slide; parent = parent.parentElement) {
      const colour = parse(getComputedStyle(parent).backgroundColor);
      if (colour && colour.a > .5) return colour;
    }
    return fieldColour;
  };
  const relative = (rect) => ({ x: round((rect.left - box.left) / box.width), y: round((rect.top - box.top) / box.height), w: round(rect.width / box.width), h: round(rect.height / box.height) });

  const found = [];
  const indexOf = new Map();
  for (const element of slide.querySelectorAll('*')) {
    const tag = element.tagName.toLowerCase();
    if (tag !== 'svg' && element.closest('svg')) continue;
    const rect = element.getBoundingClientRect();
    const share = rect.width * rect.height / area;
    if (share < .012 || share > .9 || !visible(element)) continue;
    let kind = null;
    if (/^(img|svg|canvas|video|picture)$/.test(tag)) kind = 'media';
    else {
      const style = getComputedStyle(element);
      const colour = parse(style.backgroundColor);
      const outlined = /inset/.test(style.boxShadow) || ['Top', 'Right', 'Bottom', 'Left'].every((side) => parseFloat(style[`border${side}Width`]) >= 1 && style[`border${side}Style`] !== 'none');
      if (colour && colour.a > .5) {
        const back = behind(element);
        const same = Math.abs(colour.r - back.r) + Math.abs(colour.g - back.g) + Math.abs(colour.b - back.b) < 9;
        if (!same) kind = toneOf(colour);
        else if (outlined) kind = 'outline';
      } else if (outlined) kind = 'outline';
    }
    if (!kind) continue;
    indexOf.set(element, found.length);
    found.push({ element, kind, rect, share: round(share), parent: -1, content: null, text: [] });
  }
  const surfaceOf = (element) => {
    for (let parent = element; parent && parent !== slide; parent = parent.parentElement) {
      if (indexOf.has(parent) && found[indexOf.get(parent)].kind !== 'media') return indexOf.get(parent);
    }
    return -1;
  };
  const topOf = (index) => {
    while (index >= 0 && found[index].parent >= 0) index = found[index].parent;
    return index;
  };
  const grow = (surface, rect) => {
    const content = surface.content;
    surface.content = content
      ? { left: Math.min(content.left, rect.left), top: Math.min(content.top, rect.top), right: Math.max(content.right, rect.right), bottom: Math.max(content.bottom, rect.bottom) }
      : { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  };
  for (const surface of found) surface.parent = surface.element.parentElement ? surfaceOf(surface.element.parentElement) : -1;

  const runs = [];
  const walker = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const text = node.textContent.replace(/\s+/g, ' ').trim();
    const element = node.parentElement;
    if (!text || !element || element.closest('script,style,noscript') || !visible(element)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const lines = [...range.getClientRects()].filter((line) => line.width && line.height);
    if (!lines.length) continue;
    const rect = { left: Math.min(...lines.map((line) => line.left)), top: Math.min(...lines.map((line) => line.top)), right: Math.max(...lines.map((line) => line.right)), bottom: Math.max(...lines.map((line) => line.bottom)) };
    rect.width = rect.right - rect.left;
    rect.height = rect.bottom - rect.top;
    const style = getComputedStyle(element);
    const weight = style.fontWeight === 'bold' ? 700 : Number(style.fontWeight) || 400;
    // Text wider than the block that carries it spills over the block's edge. Only the
    // width is judged: the line box of display type is taller than its glyphs.
    const carrier = surfaceOf(element);
    const spills = carrier >= 0 && (rect.left < found[carrier].rect.left - 3 || rect.right > found[carrier].rect.right + 3);
    runs.push({ text, rect, size: Math.round(parseFloat(style.fontSize) * 10) / 10, bold: weight >= 600, colour: style.color, surface: topOf(carrier), spills, heading: Boolean(element.closest('h1,h2')) });
  }
  // A block can be drawn around its content without being its DOM ancestor (an overlaid
  // outline, a lane behind nodes), so what a surface holds is decided by position.
  const holds = (outer, inner) => {
    const x = (inner.left + inner.right) / 2;
    const y = (inner.top + inner.bottom) / 2;
    return x >= outer.left && x <= outer.right && y >= outer.top && y <= outer.bottom;
  };
  const tops = found.map((surface, index) => index).filter((index) => found[index].parent < 0 && found[index].kind !== 'media').sort((a, b) => found[a].share - found[b].share);
  for (const run of runs) {
    if (run.surface < 0) run.surface = tops.find((index) => holds(found[index].rect, run.rect)) ?? -1;
    for (const index of tops) {
      if (index !== run.surface && !holds(found[index].rect, run.rect)) continue;
      grow(found[index], run.rect);
      found[index].text.push(run.text);
    }
  }
  for (const index of tops) {
    for (const other of found) if (other !== found[index] && other.share < found[index].share && holds(found[index].rect, other.rect)) grow(found[index], other.rect);
  }

  const drawn = (element) => visible(element) && element.getBoundingClientRect().width > 0;
  const mark = [...slide.querySelectorAll('[class*="logo" i],img[class~="brand"],[alt*="logo" i],[alt*="moex" i],[alt*="биржа"],[alt*="Биржа"],[alt*="БИРЖА"],[aria-label*="logo" i]')].some(drawn);
  // The same small picture on slide after slide is page furniture even when nothing names it a logo.
  const pictures = [...slide.querySelectorAll('img')].filter(drawn).map((image) => {
    const rect = image.getBoundingClientRect();
    const source = image.currentSrc || image.src || '';
    const step = Math.max(1, Math.floor(source.length / 512));
    let hash = 0;
    for (let position = 0; position < source.length; position += step) hash = (hash * 31 + source.charCodeAt(position)) | 0;
    return { key: `${source.length}:${hash}`, share: round(rect.width * rect.height / area) };
  });
  return {
    index: slides.indexOf(slide),
    count: slides.length,
    heading: (slide.querySelector('h1,h2')?.innerText || '').replace(/\s+/g, ' ').trim(),
    field: toneOf(fieldColour),
    logo: mark,
    pictures,
    surfaces: found.map((surface) => {
      const content = surface.content;
      const filled = content ? Math.max(0, Math.min(content.right, surface.rect.right) - Math.max(content.left, surface.rect.left)) * Math.max(0, Math.min(content.bottom, surface.rect.bottom) - Math.max(content.top, surface.rect.top)) : 0;
      return { kind: surface.kind, ...relative(surface.rect), share: surface.share, parent: surface.parent, top: surface.parent < 0, fill: round(filled / (surface.rect.width * surface.rect.height)), text: surface.text.join(' ').slice(0, 160) };
    }),
    runs: runs.map(({ rect, ...run }) => ({ ...run, ...relative(rect) })),
  };
}

const COLUMNS = 32;
const ROWS = 18;
function raster(surfaces) {
  const cells = new Uint8Array(COLUMNS * ROWS);
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLUMNS; column++) {
      const x = (column + .5) / COLUMNS;
      const y = (row + .5) / ROWS;
      if (surfaces.some((surface) => x >= surface.x && x <= surface.x + surface.w && y >= surface.y && y <= surface.y + surface.h)) cells[row * COLUMNS + column] = 1;
    }
  }
  return cells;
}
const filledShare = (cells) => cells.reduce((sum, cell) => sum + cell, 0) / cells.length;
const areaOf = (surface) => surface.w * surface.h;
function rectOverlap(a, b) {
  const shared = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return shared / (areaOf(a) + areaOf(b) - shared || 1);
}
/** Two slides share a silhouette when their surfaces divide the canvas the same way. */
function sameDivision(a, b) {
  const free = new Set(b);
  let matched = 0;
  for (const surface of a) {
    let best = null;
    for (const other of free) if (!best || rectOverlap(surface, other) > rectOverlap(surface, best)) best = other;
    if (best && rectOverlap(surface, best) >= .6) {
      free.delete(best);
      matched += (areaOf(surface) + areaOf(best)) / 2;
    }
  }
  const total = (surfaces) => surfaces.reduce((sum, surface) => sum + areaOf(surface), 0);
  return matched / Math.max(total(a), total(b), 1e-9);
}

/** Single-deck observations: empty surfaces, accents, walls of frames, repeated strips and silhouettes. */
export function analyzeComposition(slides) {
  const observations = [];
  const accents = [];
  const note = (kind, message, slide) => observations.push(slide ? { kind, slide, message } : { kind, message });
  const walls = [];
  const strips = [];
  const shapes = [];
  slides.forEach((slide, index) => {
    const number = index + 1;
    const top = slide.surfaces.filter((surface) => surface.top);
    const frames = top.filter((surface) => surface.kind !== 'media');

    const hollow = frames.filter((surface) => surface.share >= .08 && surface.fill < .34);
    if (hollow.length) note('hollow-surface', `Slide ${number}: ${hollow.length === 1 ? 'a large surface is' : `${hollow.length} large surfaces are`} mostly empty — content covers ${hollow.map((surface) => `${percent(surface.fill)} of ${surface.text ? quote(surface.text, 36) : 'an empty block'}`).join(', ')}. Size a surface from its content, give the room to the main object, or set the text on the open field.`, number);

    const spilled = slide.runs.filter((item) => item.spills);
    if (spilled.length) note('text-spills', `Slide ${number}: text runs past the edge of its own block — ${spilled.slice(0, 3).map((item) => quote(item.text, 40)).join(', ')}. Widen the block, let the text wrap or step the size down the scale.`, number);

    const isRedInside = (surface) => {
      for (let parent = surface.parent; parent >= 0; parent = slide.surfaces[parent].parent) if (slide.surfaces[parent].kind === 'red') return true;
      return false;
    };
    // A thin red rule or bar without text is decoration, not an accent.
    const red = slide.surfaces.filter((surface) => surface.kind === 'red' && !isRedInside(surface) && (surface.text || surface.share >= .05));
    if (slide.field === 'red') accents.push({ slide: number, share: 1, text: slide.heading || slide.runs[0]?.text || '' });
    else {
      for (const surface of red) accents.push({ slide: number, share: surface.share, text: surface.text });
      if (red.length > 1) note('several-accents', `Slide ${number}: red marks ${red.length} separate surfaces (${red.map((surface) => quote(surface.text, 30)).join(', ')}). One focus per slide: keep red on the one that carries the point.`, number);
    }

    const cover = raster(frames);
    if (filledShare(cover) >= .5) walls.push(number);
    if (frames.some((surface) => surface.w >= .7 && surface.h <= .13 && surface.y >= .68 && surface.text)) strips.push(number);
    if (top.length >= 2) shapes.push({ number, surfaces: top });
  });

  const total = slides.length;
  if (total >= 4 && walls.length / total >= .75) note('frame-wall', `${walls.length} of ${total} slides are walls of frames: painted surfaces cover at least half of the canvas (slides ${walls.join(', ')}). A frame should join or separate something. Let some points stand as open typography, a full field, a table or a diagram.`);
  if (strips.length >= Math.max(3, Math.ceil(total / 3))) note('repeated-strip', `A full-width strip closes ${strips.length} of ${total} slides (${strips.join(', ')}). Keep it only where the title has not already said the conclusion. A condition belongs beside the statement it qualifies, not in the strip.`);

  // Page furniture. The logo belongs on the cover and the closing slide; a line of small
  // text above the title, repeated across the deck, is a header strip.
  const sameSmallPicture = new Map();
  slides.forEach((slide, index) => {
    for (const key of new Set((slide.pictures || []).filter((picture) => picture.share <= .06).map((picture) => picture.key))) sameSmallPicture.set(key, [...(sameSmallPicture.get(key) || []), index + 1]);
  });
  const repeatedPicture = new Set([...sameSmallPicture.values()].filter((numbers) => numbers.length >= 3).flat());
  const marked = slides.map((slide, index) => index + 1).filter((number) => number > 1 && number < total && (slides[number - 1].logo || repeatedPicture.has(number)));
  if (marked.length >= 2) note('repeated-logo', `The logo is on ${marked.length} content slides (${marked.join(', ')}). It belongs on the cover and the closing slide; on every slide it is page furniture. Take it off the content slides unless the owner asked for it there.`);

  const headers = [];
  slides.forEach((slide, index) => {
    const title = slide.runs.find((item) => item.heading);
    if (!title) return;
    const above = slide.runs.find((item) => !item.heading && letters(item.text) >= 3 && item.y < .2 && item.y + item.h <= title.y + .005 && item.size <= title.size * .6);
    if (above) headers.push({ number: index + 1, text: above.text });
  });
  if (headers.length >= Math.max(3, Math.ceil(total / 2))) note('running-header', `${headers.length} of ${total} slides carry a line above the title (${headers.slice(0, 3).map((header) => `${header.number} ${quote(header.text, 40)}`).join('; ')}${headers.length > 3 ? '; …' : ''}). The title already names the slide: a deck or section name repeated above it or in a corner is a header strip. Remove it; where slides cannot be told apart without a section mark, put the mark into the title block.`);

  // One type scale: sizes a few percent apart do not read as different levels.
  const sizes = [...new Set(slides.flatMap((slide) => slide.runs.filter((item) => /[\p{L}\p{N}]/u.test(item.text)).map((item) => Math.round(item.size))))].filter((size) => size >= 12).sort((a, b) => a - b);
  const steps = [];
  for (const size of sizes) {
    const last = steps[steps.length - 1];
    if (last && size / last[last.length - 1] < 1.08) last.push(size);
    else steps.push([size]);
  }
  const crowded = steps.filter((step) => step.length >= 3);
  if (crowded.length) note('type-scale', `The deck sets text in ${sizes.length} sizes, and some sit only a few percent apart: ${crowded.map((step) => step.join(' · ')).join('; ')} px. Sizes that close do not read as different levels. Take every size from one scale and leave a clear step between roles.`);

  const group = shapes.map((_, index) => index);
  const root = (index) => (group[index] === index ? index : (group[index] = root(group[index])));
  for (let a = 0; a < shapes.length; a++) for (let b = a + 1; b < shapes.length; b++) if (sameDivision(shapes[a].surfaces, shapes[b].surfaces) >= .75) group[root(b)] = root(a);
  const families = new Map();
  shapes.forEach((shape, index) => families.set(root(index), [...(families.get(root(index)) || []), shape.number]));
  for (const numbers of families.values()) {
    if (numbers.length > 1) note('shared-silhouette', `Slides ${numbers.join(', ')} share one silhouette. Keep it if they are a series answering one question about different subjects; otherwise compose each from its own relationship.`);
  }

  if (new Set(accents.map((accent) => accent.slide)).size >= 2) {
    const shown = accents.slice(0, 14).map((accent) => `${accent.slide} ${quote(accent.text, 34)}`).join('; ');
    note('accent-meaning', `Red marks: ${shown}${accents.length > 14 ? `; and ${accents.length - 14} more` : ''}. Say in one phrase what red means in this deck — focus, current step or risk — and repaint whatever does not fit.`);
  }
  return { observations, accents };
}

/**
 * A source phrase rendered as a bold lead and a muted tail reads as a heading and
 * a caption. Report phrases cut by styling in the middle of a clause.
 */
export function findSplitPassages(source, slides) {
  const observations = [];
  const pages = slides.map((slide) => {
    let text = '';
    const owner = [];
    slide.runs.forEach((run, index) => {
      const piece = normalizeText(run.text);
      if (!piece) return;
      if (text) { text += ' '; owner.push(index); }
      text += piece;
      for (let position = 0; position < piece.length; position++) owner.push(index);
    });
    return { text, owner };
  });
  const seen = new Set();
  for (const raw of source.replace(/```[\s\S]*?```/g, '').split(/\r?\n/)) {
    const emphasised = [...raw.matchAll(/(\*\*|__)(.+?)\1/g)].map((match) => normalizeText(match[2]));
    const passage = normalizeText(raw.replace(/^\s*#{1,6}\s+/, '').replace(/^\s*[-*+]\s+/, '').replace(/^\s*\d+[.)]\s+/, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, ''));
    if (passage.length < 16 || passage.split(' ').length < 3 || seen.has(passage)) continue;
    seen.add(passage);
    pages.forEach((page, pageIndex) => {
      const start = page.text.indexOf(passage);
      if (start < 0) return;
      const runs = slides[pageIndex].runs;
      for (let position = start + 1; position < start + passage.length; position++) {
        const before = page.owner[position - 1];
        const after = page.owner[position];
        if (before === after) continue;
        const a = runs[before];
        const b = runs[after];
        if (a.colour === b.colour && Math.abs(a.size - b.size) / Math.max(a.size, b.size) <= .12) continue;
        const lead = passage.slice(0, position - start).trimEnd();
        const tail = passage.slice(position - start).trimStart();
        const natural = /[:;.!?…—–,·)»"-]$/u.test(lead) || /^[(—–·→«"]/u.test(tail) || /\d/.test(lead) || emphasised.some((span) => lead.endsWith(span));
        if (!natural) observations.push({ kind: 'split-phrase', slide: pageIndex + 1, message: `Slide ${pageIndex + 1}: the source phrase ${quote(passage, 80)} is cut by styling after ${quote(lead, 40)}. One sentence now reads as a heading and a caption. Keep the phrase in one style, or divide it only where the author did.` });
        return;
      }
    });
  }
  return observations;
}

/** What a redesign changed besides the look: order, titles, text, rank and grouping. */
export function compareWithBaseline(baseline, current) {
  const observations = [];
  const note = (kind, message, slide) => observations.push(slide ? { kind, slide, message } : { kind, message });
  const wordsOf = (slide) => new Set(normalizeText(slide.runs.map((run) => run.text).join(' ')).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
  const before = baseline.map(wordsOf);
  const after = current.map(wordsOf);
  const similarity = (a, b) => {
    let shared = 0;
    for (const word of a) if (b.has(word)) shared++;
    const union = a.size + b.size - shared;
    return union ? shared / union : 0;
  };
  const scores = [];
  baseline.forEach((old, i) => current.forEach((now, j) => {
    const score = similarity(before[i], after[j]) + (old.heading && squash(old.heading) === squash(now.heading) ? .5 : 0);
    if (score >= .35) scores.push({ i, j, score });
  }));
  scores.sort((a, b) => b.score - a.score || Math.abs(a.i - a.j) - Math.abs(b.i - b.j));
  const baselineOf = new Map();
  const taken = new Set();
  for (const { i, j } of scores) {
    if (taken.has(i) || baselineOf.has(j)) continue;
    taken.add(i);
    baselineOf.set(j, i);
  }
  const pairs = [...baselineOf].map(([j, i]) => ({ current: j + 1, baseline: i + 1 })).sort((a, b) => a.current - b.current);
  const removed = baseline.map((_, i) => i + 1).filter((number) => !taken.has(number - 1));
  const added = current.map((_, j) => j + 1).filter((number) => !baselineOf.has(number - 1));
  if (removed.length) note('slides-removed', `Previous slides without a counterpart: ${removed.map((number) => `${number} ${quote(baseline[number - 1].heading || '', 40)}`).join(', ')}.`);
  if (added.length) note('slides-added', `New slides without a counterpart: ${added.map((number) => `${number} ${quote(current[number - 1].heading || '', 40)}`).join(', ')}.`);
  const moved = pairs.filter((pair, index) => pairs.slice(0, index).some((earlier) => earlier.baseline > pair.baseline) || pairs.slice(index + 1).some((later) => later.baseline < pair.baseline));
  if (moved.length) note('order-changed', `Slide order changed: ${moved.map((pair) => `slide ${pair.current} was ${pair.baseline}`).join(', ')}. Order is part of approved content: restore it or report the change as a suggestion.`);

  const lost = new Map();
  const gained = new Map();
  const remember = (map, text, slide) => map.set(text, [...(map.get(text) || []), slide]);
  for (const pair of pairs) {
    const old = baseline[pair.baseline - 1];
    const now = current[pair.current - 1];
    const number = pair.current;
    const oldText = squash(old.runs.map((run) => run.text).join(''));
    const nowText = squash(now.runs.map((run) => run.text).join(''));
    for (const run of old.runs) if (letters(run.text) >= 3 && !nowText.includes(squash(run.text))) remember(lost, normalizeText(run.text), number);
    for (const run of now.runs) if (letters(run.text) >= 3 && !oldText.includes(squash(run.text))) remember(gained, normalizeText(run.text), number);

    if (old.heading && now.heading && squash(old.heading) !== squash(now.heading)) {
      note('title-changed', `Slide ${number}: the title was ${quote(old.heading)}, now ${quote(now.heading)}${nowText.includes(squash(old.heading)) ? '; the former title remains as supporting text' : ''}. Titles of approved content stay; offer a sharper one separately.`, number);
    }

    // The same words may now sit in several text nodes (a line break, a nowrap span),
    // and a label may repeat on the slide: search the joined text, one occurrence per use.
    const owner = [];
    now.runs.forEach((run, runIndex) => { for (let position = squash(run.text).length; position > 0; position--) owner.push(runIndex); });
    const used = new Map();
    const counterpart = (run) => {
      const key = squash(run.text);
      let at = -1;
      if (key.length >= 6) {
        at = nowText.indexOf(key, used.get(key) ?? 0);
        if (at < 0) at = nowText.indexOf(key);
      } else {
        let offset = 0;
        const starts = now.runs.map((candidate) => { const start = offset; offset += squash(candidate.text).length; return squash(candidate.text) === key ? start : -1; }).filter((start) => start >= 0);
        at = starts.find((start) => start >= (used.get(key) ?? 0)) ?? starts[0] ?? -1;
      }
      if (at < 0) return undefined;
      used.set(key, at + key.length);
      const parts = [...new Set(owner.slice(at, at + key.length))].map((runIndex) => now.runs[runIndex]);
      return { first: parts[0], size: Math.max(...parts.map((part) => part.size)), surface: parts[0].surface, heading: parts.some((part) => part.heading) };
    };
    const matched = old.runs.map((run) => ({ run, twin: letters(run.text) >= 3 ? counterpart(run) : undefined }));
    // Re-ranking, not re-scaling: a text that was smaller than the leading text is now
    // the dominant one, and their ratio has roughly doubled. A deck-wide change of type
    // scale keeps the order and is not reported; numerals enlarged in place are skipped.
    const ranked = matched.filter(({ run, twin }) => twin && !run.heading && !twin.heading && letters(run.text) >= 6);
    const topBefore = Math.max(...ranked.map((item) => item.run.size), 0);
    const topNow = Math.max(...ranked.map((item) => item.twin.size), 0);
    const raised = [];
    for (const item of ranked) {
      if (item.twin.size < topNow * .9) continue;
      const gain = (other) => (item.twin.size / other.twin.size) / (item.run.size / other.run.size);
      const passed = ranked.find((other) => other !== item && other.run.size >= topBefore * .9 && item.run.size < other.run.size * .95 && item.twin.size >= other.twin.size * 1.3 && gain(other) >= 1.8);
      if (!passed) continue;
      const onRed = item.twin.surface >= 0 && now.surfaces[item.twin.surface].kind === 'red' && !(item.run.surface >= 0 && old.surfaces[item.run.surface].kind === 'red');
      raised.push(`${quote(item.run.text, 44)}${onRed ? ' (now on red)' : ''} outranks ${quote(passed.run.text, 44)}, which led before`);
    }
    if (raised.length) note('rank-changed', `Slide ${number}: the order of emphasis changed — ${raised.slice(0, 3).join('; ')}${raised.length > 3 ? `; and ${raised.length - 3} more` : ''}. Re-ranking text changes the argument: confirm the raised text is the point of the slide. A caption, or a line that repeats the title, keeps its rank.`, number);

    for (const { run, twin } of matched) {
      if (!twin || run.surface < 0 || run.heading || letters(run.text) < 12) continue;
      const mates = matched.filter((other) => other.run !== run && other.twin && other.twin.first !== twin.first && other.run.surface === run.surface);
      if (!mates.length) continue;
      const places = mates.map((mate) => mate.twin.surface);
      const together = Math.max(...[...new Set(places)].map((place) => places.filter((value) => value === place).length)) > places.length / 2;
      const apart = twin.surface >= 0 ? !places.includes(twin.surface) : places.every((place) => place >= 0);
      if (!together || !apart) continue;
      // A group label lifted above its own block is still its header.
      const home = now.surfaces[[...new Set(places)].sort((x, y) => places.filter((value) => value === y).length - places.filter((value) => value === x).length)[0]];
      const label = twin.first;
      if (home && run === old.runs.find((candidate) => candidate.surface === run.surface) && label.y + label.h <= home.y + .02 && label.x < home.x + home.w && label.x + label.w > home.x) continue;
      const distance = (mate) => Math.abs(mate.run.y + mate.run.h / 2 - run.y - run.h / 2) + Math.abs(mate.run.x + mate.run.w / 2 - run.x - run.w / 2);
      const nearest = mates.slice().sort((a, b) => distance(a) - distance(b))[0];
      note('left-its-group', `Slide ${number}: ${quote(run.text, 60)} stood in one block with ${quote(nearest.run.text, 44)}${mates.length > 1 ? ` and ${mates.length - 1} more` : ''}; now it is set apart. If it qualifies or conditions that block, return it there.`, number);
    }
  }

  const everywhere = Math.max(3, Math.ceil(pairs.length / 2));
  const report = (map, kind, single, repeated) => {
    const perSlide = new Map();
    for (const [text, numbers] of map) {
      if (numbers.length >= everywhere) note(kind, repeated(quote(text, 60), numbers.length));
      else for (const number of numbers) perSlide.set(number, [...(perSlide.get(number) || []), text]);
    }
    for (const [number, texts] of [...perSlide].sort((a, b) => a[0] - b[0])) note(kind, single(number, texts.slice(0, 5).map((text) => quote(text, 60)).join(', '), texts.length), number);
  };
  report(lost, 'text-missing', (number, texts, count) => `Slide ${number}: text of the previous version is not visible — ${texts}${count > 5 ? ` and ${count - 5} more` : ''}.`, (text, count) => `${text} was on ${count} slides of the previous version and is gone. Removing a repeated element is the owner's decision: restore it or report it.`);
  report(gained, 'text-added', (number, texts, count) => `Slide ${number}: text the previous version did not have — ${texts}${count > 5 ? ` and ${count - 5} more` : ''}. Do not add claims or labels that are not in the source.`, (text, count) => `${text} appears on ${count} slides and was not in the previous version.`);

  const marksBefore = baseline.filter((slide) => slide.logo).length;
  const marksNow = current.filter((slide) => slide.logo).length;
  if (marksBefore >= 2 && marksNow <= marksBefore / 2) note('logo-removed', `The logo was on ${marksBefore} slides of the previous version and is on ${marksNow} now. The cover and the closing slide are its place; name the removal in the delivery note, and put it back on content slides only if the owner asks.`);
  return { pairs, removedSlides: removed, addedSlides: added, observations };
}
