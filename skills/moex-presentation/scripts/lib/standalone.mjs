import { readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { protectInputs } from './output-paths.mjs';

export const STANDALONE_POLICY = "default-src 'none'; img-src data:; font-src data:; media-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
const mimeTypes = new Map(Object.entries({
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.vtt': 'text/vtt'
}));
export const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const decodeEntities = value => value.replace(/&(?:#(x[0-9a-f]+|\d+);?|(amp|quot|apos|lt|gt|colon|Tab|NewLine);)/gi, (raw, numeric, named) => {
  if (numeric) {
    const point = numeric[0].toLowerCase() === 'x' ? parseInt(numeric.slice(1), 16) : parseInt(numeric, 10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '\ufffd';
  }
  return ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', colon: ':', tab: '\t', newline: '\n' })[named.toLowerCase()] || raw;
});
const decodeCss = value => value.replace(/\\([0-9a-f]{1,6})(?:\s)?|\\(.)/gi, (_, hex, char) => hex ? String.fromCodePoint(parseInt(hex, 16)) : char);
const safeRaw = (value, tag) => value.replace(new RegExp(`</${tag}`, 'gi'), match => `<\\/${match.slice(2)}`);
const attribute = (tag, name) => tag.attributes.find(item => item.name.toLowerCase() === name);
const attrValue = (tag, name) => attribute(tag, name)?.value;
const without = (tag, names) => ({ ...tag, attributes: tag.attributes.filter(item => !names.includes(item.name.toLowerCase())) });

// A small tokenizer, rather than replacing tags with regular expressions. Quoted
// > characters and entity-encoded paths retain their meaning when serialized.
function readTag(html, offset) {
  const start = offset;
  let cursor = offset + 1;
  const closing = html[cursor] === '/';
  if (closing) cursor++;
  const nameMatch = /^[A-Za-z][\w:-]*/.exec(html.slice(cursor));
  if (!nameMatch) throw new Error(`Invalid HTML tag at character ${start}.`);
  const name = nameMatch[0];
  cursor += name.length;
  const attributes = [];
  const seen = new Set();
  while (cursor < html.length) {
    while (/\s/.test(html[cursor] || '') && cursor < html.length) cursor++;
    if (html[cursor] === '>') return { name, closing, attributes, selfClosing: false, end: cursor + 1 };
    if (html.slice(cursor, cursor + 2) === '/>') return { name, closing, attributes, selfClosing: true, end: cursor + 2 };
    if (closing) throw new Error(`Unexpected attributes on closing ${name} tag.`);
    const match = /^[^\s=/>"'<`]+/.exec(html.slice(cursor));
    if (!match) throw new Error(`Invalid attribute in ${name} at character ${cursor}.`);
    const attributeName = match[0];
    const normalized = attributeName.toLowerCase();
    if (seen.has(normalized)) throw new Error(`Duplicate attribute ${attributeName} on ${name}.`);
    seen.add(normalized);
    cursor += attributeName.length;
    while (/\s/.test(html[cursor] || '') && cursor < html.length) cursor++;
    let value = null;
    if (html[cursor] === '=') {
      cursor++;
      while (/\s/.test(html[cursor] || '') && cursor < html.length) cursor++;
      const quote = html[cursor];
      if (quote === '"' || quote === "'") {
        const end = html.indexOf(quote, cursor + 1);
        if (end < 0) throw new Error(`Unclosed attribute ${attributeName}.`);
        value = html.slice(cursor + 1, end);
        cursor = end + 1;
      } else {
        const unquoted = /^[^\s>"'<=`]+/.exec(html.slice(cursor));
        if (!unquoted) throw new Error(`Missing value for ${attributeName}.`);
        value = unquoted[0];
        cursor += value.length;
      }
      value = decodeEntities(value);
    }
    attributes.push({ name: attributeName, value });
  }
  throw new Error(`Unclosed ${name} tag.`);
}
const serializeTag = tag => `<${tag.closing ? '/' : ''}${tag.name}${tag.attributes.map(item => ` ${item.name}${item.value === null ? '' : `="${escapeHtml(item.value)}"`}`).join('')}${tag.selfClosing ? '/' : ''}>`;

function localPath(reference, fromFile) {
  const value = reference.trim();
  if (!value || /[\u0000-\u001f\u007f]/.test(value)) throw new Error(`Invalid local resource path in ${fromFile}.`);
  if (/^(?:\/\/|\\\\)/.test(value)) throw new Error(`Network resources are not permitted: ${value}`);
  if (/^file:/i.test(value)) {
    const url = new URL(value);
    if (url.hostname) throw new Error(`Network file resources are not permitted: ${value}`);
    return { filename: fileURLToPath(url), fragment: url.hash };
  }
  const isWindowsPath = /^[a-z]:[\\/]/i.test(value);
  if (!isWindowsPath && /^[a-z][a-z\d+.-]*:/i.test(value)) throw new Error(`External resource is not permitted: ${value}`);
  const hash = value.indexOf('#');
  const fragment = hash < 0 ? '' : value.slice(hash);
  const pathname = (hash < 0 ? value : value.slice(0, hash)).split('?')[0];
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { throw new Error(`Invalid URL encoding: ${value}`); }
  return { filename: path.resolve(path.dirname(fromFile), decoded), fragment };
}

function readQuoted(text, start) {
  const quote = text[start];
  let cursor = start + 1;
  while (cursor < text.length) {
    if (text[cursor] === '\\') { cursor += 2; continue; }
    if (text[cursor] === quote) return cursor + 1;
    cursor++;
  }
  throw new Error('Unclosed CSS string.');
}
function cssUrl(text, start) {
  const opening = /^url\s*\(/i.exec(text.slice(start));
  if (!opening) return null;
  let cursor = start + opening[0].length;
  while (/\s/.test(text[cursor] || '') && cursor < text.length) cursor++;
  const contentStart = cursor;
  let value;
  if (text[cursor] === '"' || text[cursor] === "'") {
    cursor = readQuoted(text, cursor);
    value = text.slice(contentStart + 1, cursor - 1);
    while (/\s/.test(text[cursor] || '') && cursor < text.length) cursor++;
  } else {
    while (cursor < text.length && text[cursor] !== ')') cursor++;
    value = text.slice(contentStart, cursor).trim();
  }
  if (text[cursor] !== ')') throw new Error('Unclosed CSS url().');
  return { value: decodeCss(value), end: cursor + 1 };
}

export async function bundleHtml(inputFile) {
  const input = path.resolve(inputFile);
  const resources = new Set([input]);
  const cache = new Map();
  async function read(filename, encoding) {
    const file = path.resolve(filename);
    resources.add(file);
    const info = await stat(file);
    if (!info.isFile()) throw new Error(`Resource is not a regular file: ${file}`);
    if (info.size > 128 * 1024 * 1024) throw new Error(`Resource exceeds 128 MiB: ${file}`);
    const key = `${file}:${encoding || 'binary'}`;
    if (!cache.has(key)) cache.set(key, await readFile(file, encoding));
    return cache.get(key);
  }
  async function dataUrl(reference, fromFile) {
    const value = reference.trim();
    if (value.startsWith('#')) return value;
    if (/^data:/i.test(value)) {
      if (!/^data:(?:image\/(?:svg\+xml|png|jpeg|gif|webp|avif|x-icon)|font\/(?:woff2?|ttf|otf)|application\/(?:font-woff|vnd\.ms-fontobject)|video\/(?:mp4|webm)|audio\/(?:mpeg|ogg|wav)|text\/vtt)[;,]/i.test(value)) throw new Error('Unsupported data URL resource type.');
      return value;
    }
    const { filename, fragment } = localPath(value, fromFile);
    const mime = mimeTypes.get(path.extname(filename).toLowerCase());
    if (!mime) throw new Error(`Unsupported resource type: ${filename}`);
    return `data:${mime};base64,${(await read(filename)).toString('base64')}${fragment}`;
  }
  async function inlineCss(css, fromFile, ancestry = []) {
    let out = '';
    let cursor = 0;
    while (cursor < css.length) {
      if (css.slice(cursor, cursor + 2) === '/*') {
        const end = css.indexOf('*/', cursor + 2);
        if (end < 0) throw new Error('Unclosed CSS comment.');
        out += css.slice(cursor, end + 2); cursor = end + 2; continue;
      }
      if (css[cursor] === '"' || css[cursor] === "'") {
        const end = readQuoted(css, cursor);
        out += css.slice(cursor, end); cursor = end; continue;
      }
      if (/^@import\b/i.test(css.slice(cursor))) {
        let next = cursor + 7;
        while (/\s/.test(css[next] || '') && next < css.length) next++;
        let reference;
        const parsed = cssUrl(css, next);
        if (parsed) { reference = parsed.value; next = parsed.end; }
        else if (css[next] === '"' || css[next] === "'") {
          const end = readQuoted(css, next); reference = decodeCss(css.slice(next + 1, end - 1)); next = end;
        } else throw new Error('CSS @import needs a quoted local path.');
        const end = css.indexOf(';', next);
        if (end < 0) throw new Error('Unclosed CSS @import.');
        const condition = css.slice(next, end).trim();
        if (/\b(?:layer|supports)\s*\(/i.test(condition)) throw new Error('Inline CSS layer/supports imports before building.');
        const { filename } = localPath(reference, fromFile);
        if (ancestry.includes(filename)) throw new Error(`Circular CSS import: ${filename}`);
        const content = await inlineCss(await read(filename, 'utf8'), filename, [...ancestry, filename]);
        out += condition ? `@media ${condition} {\n${content}\n}` : content;
        cursor = end + 1; continue;
      }
      if ((cursor === 0 || !/[\w-]/.test(css[cursor - 1])) && /^url\s*\(/i.test(css.slice(cursor))) {
        const parsed = cssUrl(css, cursor);
        const value = await dataUrl(parsed.value, fromFile);
        out += `url("${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '')}")`;
        cursor = parsed.end; continue;
      }
      out += css[cursor++];
    }
    return out;
  }
  const source = await read(input, 'utf8');
  if (!/^\s*<!doctype\s+html\s*>/i.test(source)) throw new Error('Input must be a complete HTML document with <!doctype html>.');
  let output = '';
  let cursor = 0;
  let sawHead = false;
  while (cursor < source.length) {
    const start = source.indexOf('<', cursor);
    if (start < 0) { output += source.slice(cursor); break; }
    output += source.slice(cursor, start);
    if (source.slice(start, start + 4) === '<!--') {
      const end = source.indexOf('-->', start + 4);
      if (end < 0) throw new Error('Unclosed HTML comment.');
      output += source.slice(start, end + 3); cursor = end + 3; continue;
    }
    if (/^<!doctype\s+html\s*>/i.test(source.slice(start))) {
      const end = source.indexOf('>', start); output += source.slice(start, end + 1); cursor = end + 1; continue;
    }
    if (!/^<\/?[A-Za-z]/.test(source.slice(start))) {
      // A literal comparison such as "x < 5" is valid text in HTML.
      output += '<'; cursor = start + 1; continue;
    }
    const tag = readTag(source, start);
    const name = tag.name.toLowerCase();
    cursor = tag.end;
    if (tag.closing) { output += serializeTag(tag); continue; }
    if (['base', 'iframe', 'object', 'embed', 'frame', 'frameset', 'form'].includes(name)) throw new Error(`Unsupported active element: ${name}.`);
    for (const item of tag.attributes) {
      const key = item.name.toLowerCase();
      if (/^on/i.test(key) || ['srcdoc', 'ping', 'action', 'formaction'].includes(key)) throw new Error(`Unsupported active attribute: ${item.name}. Use the deck script for interactions.`);
      if (key === 'srcset') throw new Error('Use a single image src on the fixed desktop canvas; srcset is unsupported.');
      if (item.value !== null && ['href', 'xlink:href', 'src', 'poster', 'background'].includes(key)) {
        const normalized = item.value.replace(/[\u0000-\u0020\u007f]/g, '').toLowerCase();
        if (/^(?:javascript|vbscript):/.test(normalized)) throw new Error('Executable URL attributes are not permitted.');
      }
      if (key === 'style' && item.value !== null) item.value = await inlineCss(item.value, input);
    }
    if (name === 'meta' && attrValue(tag, 'http-equiv')) {
      const directive = attrValue(tag, 'http-equiv').toLowerCase();
      if (directive === 'content-security-policy') continue;
      if (directive !== 'content-type') throw new Error(`Unsupported meta http-equiv: ${directive}.`);
    }
    if (name === 'head') {
      sawHead = true;
      output += `${serializeTag(tag)}\n<meta http-equiv="Content-Security-Policy" content="${escapeHtml(STANDALONE_POLICY)}">`;
      continue;
    }
    if (name === 'link') {
      const rel = (attrValue(tag, 'rel') || '').toLowerCase().split(/\s+/);
      const href = attrValue(tag, 'href');
      if (!href) throw new Error('Link resource is missing href.');
      if (rel.includes('stylesheet')) {
        const { filename } = localPath(href, input);
        const css = safeRaw(await inlineCss(await read(filename, 'utf8'), filename, [filename]), 'style');
        const media = attrValue(tag, 'media');
        output += `<style${media ? ` media="${escapeHtml(media)}"` : ''}>\n${css}\n</style>`;
      } else if (rel.includes('icon')) {
        attribute(tag, 'href').value = await dataUrl(href, input); output += serializeTag(tag);
      } else throw new Error(`Unsupported link relation: ${rel.join(' ')}. A standalone deck needs no preload or remote metadata.`);
      continue;
    }
    if (name === 'script' || name === 'style') {
      const closing = new RegExp(`</${name}\\s*>`, 'gi');
      closing.lastIndex = cursor;
      const match = closing.exec(source);
      if (!match) throw new Error(`Missing closing ${name} tag.`);
      let content = source.slice(cursor, match.index);
      cursor = closing.lastIndex;
      if (name === 'script' && attrValue(tag, 'src')) {
        if (content.trim()) throw new Error('A script with src must not also contain inline code.');
        const { filename } = localPath(attrValue(tag, 'src'), input);
        content = await read(filename, 'utf8');
      }
      if (name === 'style') content = await inlineCss(content, input);
      if (name === 'script' && /\b(?:import\s*(?:\(|["'{*])|export\s+[^;]*\bfrom\s*["'])/.test(content)) throw new Error('Bundle JavaScript imports before building this standalone HTML.');
      const inlineTag = without(tag, ['src', 'integrity', 'crossorigin', 'async', 'defer']);
      output += `${serializeTag(inlineTag)}${safeRaw(content, name)}</${tag.name}>`;
      continue;
    }
    for (const key of ['src', 'poster', 'background']) {
      const item = attribute(tag, key);
      if (item?.value) item.value = await dataUrl(item.value, input);
    }
    for (const key of ['href', 'xlink:href']) {
      const item = attribute(tag, key);
      if (!item?.value) continue;
      if (name === 'image') item.value = await dataUrl(item.value, input);
      else if (name === 'use' && !item.value.startsWith('#')) throw new Error('Inline external SVG symbols before building; use href="#symbol".');
      else if (name === 'a' && /^data:/i.test(item.value)) throw new Error('Data URL navigation is not permitted.');
    }
    output += serializeTag(tag);
  }
  if (!sawHead) throw new Error('Input document needs a head element.');
  return { html: output, resources: [...resources].sort() };
}

export async function buildStandalone(inputFile, outputFile, { force = false } = {}) {
  const input = path.resolve(inputFile);
  const output = path.resolve(outputFile);
  const collision = 'Build output must differ from the editable source and its referenced resources, including filesystem aliases';
  await protectInputs(output, [input], collision);
  const result = await bundleHtml(input);
  await protectInputs(output, result.resources, collision);
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, result.html, { encoding: 'utf8', flag: force ? 'w' : 'wx' });
  return { input, output, bytes: Buffer.byteLength(result.html), resources: result.resources };
}
