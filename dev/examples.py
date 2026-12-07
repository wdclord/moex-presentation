#!/usr/bin/env python3
"""Re-render the example images and the README demo from the atlases in the skill's references/.

Development tool, not part of the skill: needs Python 3 with Pillow next to the usual
Node.js and Playwright. Run from anywhere:

    python dev/examples.py            # rewrite the skill's assets/examples/*.png and docs/readme/deck.gif
    python dev/examples.py --check    # only report images that no longer match their atlas

Slides are rendered at 1920x1080 and stored as 256-colour PNGs. Every colour that fills a
visible area keeps its exact value; only anti-aliased edges are approximated. A plain
"reduce to 256 colours" does not guarantee that and tints flat backgrounds.
"""
import io
import os
import subprocess
import sys
import tempfile

from PIL import Image, ImageChops

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKILL = os.path.join(ROOT, 'skills', 'moex-presentation')

ATLASES = {
    'frame-atlas': ['frame-01-cover', 'frame-02-answer', 'frame-03-number', 'frame-04-comparison', 'frame-05-process',
                    'frame-06-table', 'frame-07-roadmap', 'frame-08-ask', 'frame-09-scale'],
    'visual-atlas': ['01-type-cover', '02-nested-model', '03-equation', '04-dense-matrix', '05-asymmetric-process',
                     '06-decision', '07-editorial', '08-chart-led', '09-chapter'],
    'complex-structures': ['complex-01-roadmap', 'complex-02-hierarchy', 'complex-03-raci', 'complex-04-swimlane',
                           'complex-05-dependencies', 'complex-06-architecture'],
    'complex-analysis': ['complex-07-waterfall', 'complex-08-portfolio', 'complex-09-flow', 'complex-10-decision-tree',
                         'complex-11-scenarios', 'complex-12-metrics'],
}

# README demo: the first eight slides of the frame atlas, cover first.
DEMO = {'atlas': 'frame-atlas', 'slides': range(1, 9), 'size': (1200, 675), 'colours': 256,
        'durations': [2600] + [1700] * 6 + [2600], 'out': 'docs/readme/deck.gif'}


def to_palette(rgb, size=256, exact_share=0.0002, exact_max=96):
    """Palette image in which every colour covering at least exact_share of the picture is exact."""
    colours = rgb.getcolors(maxcolors=1 << 24)
    total = rgb.width * rgb.height
    if len(colours) <= size:
        keep = [colour for _, colour in colours]
        exact = keep
    else:
        colours.sort(reverse=True)
        exact = [colour for count, colour in colours[:min(exact_max, size // 2)] if count / total >= exact_share]
        keep = list(exact)
        rest = size - len(keep)
        approx = rgb.quantize(colors=rest, method=Image.Quantize.MAXCOVERAGE, dither=Image.Dither.NONE).getpalette()[:rest * 3]
        seen = set(keep)
        for i in range(0, len(approx), 3):
            colour = tuple(approx[i:i + 3])
            if colour not in seen and len(keep) < size:
                seen.add(colour)
                keep.append(colour)
    palette = Image.new('P', (1, 1))
    flat = [value for colour in keep for value in colour]
    palette.putpalette(flat + flat[:3] * (256 - len(keep)))
    out = rgb.quantize(palette=palette, dither=Image.Dither.NONE)
    # Pillow maps colours to a palette through a coarse cache, so a flat colour can land on a
    # neighbouring entry. Put every colour that fills an area back on its own exact entry.
    r, g, b = rgb.split()
    for index, (cr, cg, cb) in enumerate(exact):
        mask = ImageChops.multiply(
            ImageChops.multiply(r.point(lambda v: 255 if v == cr else 0), g.point(lambda v: 255 if v == cg else 0)),
            b.point(lambda v: 255 if v == cb else 0))
        out.paste(index, mask=mask)
    return out


def render(atlas, work):
    """Build one atlas into a standalone deck and return the folder with its slide images."""
    deck = os.path.join(work, f'{atlas}.html')
    out = os.path.join(work, f'{atlas}-render')
    for command in (['node', os.path.join(SKILL, 'scripts', 'build.mjs'), os.path.join(SKILL, 'references', f'{atlas}.html'), '--out', deck],
                    ['node', os.path.join(SKILL, 'scripts', 'verify.mjs'), deck, '--out', out]):
        done = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, encoding='utf-8')
        if done.returncode:
            sys.exit(f'{atlas}: {" ".join(command[:2])} failed\n{done.stdout}{done.stderr}')
    return out


def differing(a, b, threshold=24):
    if a.size != b.size:
        return a.width * a.height
    diff = ImageChops.difference(a, b).convert('L').point(lambda v: 255 if v > threshold else 0)
    return diff.histogram()[255]


def main():
    check = '--check' in sys.argv[1:]
    stale = []
    with tempfile.TemporaryDirectory() as work:
        for atlas, names in ATLASES.items():
            folder = render(atlas, work)
            slides = [Image.open(os.path.join(folder, f'slide-{n:02d}.png')).convert('RGB') for n in range(1, len(names) + 1)]
            for name, rgb in zip(names, slides):
                target = os.path.join(SKILL, 'assets', 'examples', f'{name}.png')
                if check:
                    stored = Image.open(target).convert('RGB') if os.path.exists(target) else None
                    changed = differing(stored, rgb) if stored else rgb.width * rgb.height
                    if changed or stored.getpixel((6, 6)) != rgb.getpixel((6, 6)):
                        stale.append(f'{name}.png: {changed} px differ from {atlas}.html')
                    continue
                data = io.BytesIO()
                to_palette(rgb).save(data, 'PNG', optimize=True)
                with open(target, 'wb') as file:
                    file.write(data.getvalue())
            if atlas == DEMO['atlas'] and not check:
                frames = [to_palette(slides[n - 1].resize(DEMO['size'], Image.LANCZOS), size=DEMO['colours']) for n in DEMO['slides']]
                frames[0].save(os.path.join(ROOT, DEMO['out']), save_all=True, append_images=frames[1:],
                               duration=DEMO['durations'], loop=0, optimize=False, disposal=1)
    if check:
        print('\n'.join(stale) if stale else 'Example images match their atlases.')
        sys.exit(1 if stale else 0)
    print(f'Wrote {sum(len(names) for names in ATLASES.values())} example images and {DEMO["out"]}.')


if __name__ == '__main__':
    main()
