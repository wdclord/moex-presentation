import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// The skill is the folder skills/moex-presentation: copying it into an agent's skills folder is a
// working install, and `npm run pack` zips exactly that folder for a release. The rest of the
// repository is documentation and development tooling. This check lists what the skill folder
// contains and reports everything that must not ship or would break outside the repository.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skill = 'skills/moex-presentation/';
function git(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw result.error || new Error(result.stderr || `git ${args[0]} failed`);
  return result.stdout;
}
const tracked = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(name => name && fs.existsSync(path.join(root, name)));
const names = tracked.filter(name => name.startsWith(skill)).map(name => name.slice(skill.length));
const problems = [];

for (const required of ['SKILL.md', 'LICENSE', 'NOTICE.md', 'agents/openai.yaml', 'references/brand.md', 'references/deck-structure.md', 'references/visual-language.md', 'references/authoring.md', 'references/visual-atlas.html', 'references/complex-slides.md', 'references/slide-craft.md', 'references/frame-system.md', 'references/frame-atlas.html', 'assets/shell.html', 'assets/deck.css', 'assets/frames.css', 'assets/deck.js', 'assets/brand/moex-logo.svg', 'assets/brand/Inter-Regular.woff2', 'assets/brand/Inter-LICENSE.txt', 'scripts/new-deck.mjs', 'scripts/build.mjs', 'scripts/verify.mjs', 'scripts/doctor.mjs']) {
  if (!names.includes(required)) problems.push(`Skill folder is missing ${required}`);
}
if (!names.some(name => /^assets\/examples\/.+\.png$/.test(name))) problems.push('Skill folder has no rendered visual examples.');
for (const required of ['README.md', 'LICENSE', 'CHANGELOG.md', 'docs/getting-started.md']) {
  if (!tracked.includes(required)) problems.push(`Repository is missing ${required}`);
}

// The licence travels with the skill, so the folder carries its own copy.
const licence = name => fs.existsSync(path.join(root, name)) ? fs.readFileSync(path.join(root, name), 'utf8').replace(/\r\n/g, '\n') : null;
if (licence('LICENSE') !== licence(`${skill}LICENSE`)) problems.push(`${skill}LICENSE differs from the repository LICENSE.`);

// Relative links and images in Markdown. Inside the skill they must stay inside the skill, because
// the folder is installed on its own; everywhere else they must point at a tracked file or folder.
for (const name of tracked.filter(name => name.endsWith('.md'))) {
  // Code samples are not links: fenced blocks and inline code are dropped before the scan.
  const text = fs.readFileSync(path.join(root, name), 'utf8').replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, '');
  const targets = [...text.matchAll(/\]\(([^)\s]+)\)/g), ...text.matchAll(/\b(?:src|href)="([^"]+)"/g)].map(match => match[1].split('#')[0]);
  for (const target of new Set(targets)) {
    if (!target || /^[a-z][a-z\d+.-]*:/i.test(target)) continue;
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(name), target)).replace(/\/$/, '');
    if (name.startsWith(skill) && !`${resolved}/`.startsWith(skill)) problems.push(`${name} links to ${target}, which is outside the skill folder.`);
    else if (!tracked.includes(resolved) && !tracked.some(other => other.startsWith(`${resolved}/`))) problems.push(`${name} links to ${target}, which does not exist.`);
  }
}

let bytes = 0;
for (const name of names) {
  if (/(?:^|\/)(?:evals|tests|outputs|node_modules|\.github|\.runtime|\.tmp|\.dist)\//.test(name) || /\.test\.mjs$|\.py$/.test(name)) problems.push(`Development or private resource in the skill folder: ${name}`);
  bytes += fs.statSync(path.join(root, skill, name)).size;
}
// The whole repository is public, so machine paths are refused in every tracked text file.
for (const name of tracked) {
  if (!/\.(?:md|mjs|js|json|yaml|yml|html|css|svg|txt|py)$/.test(name)) continue;
  const text = fs.readFileSync(path.join(root, name), 'utf8');
  if (/[A-Z]:[\\/](?:Users|dev)[\\/]|\/(?:Users|home)\/[a-z][\w.-]*\//i.test(text)) problems.push(`Local path in a public file: ${name}`);
}
if (bytes > 4 * 1024 * 1024) problems.push(`Skill folder grew to ${(bytes / 1048576).toFixed(1)} MB; keep it under 4 MB (examples are the usual cause).`);

console.log(`Skill folder: ${names.length} files, ${(bytes / 1048576).toFixed(2)} MB.`);
if (problems.length) {
  for (const problem of problems) console.error(`- ${problem}`);
  process.exit(1);
}
console.log('No missing files, broken links, development files or local paths.');
