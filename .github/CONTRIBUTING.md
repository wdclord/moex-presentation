# Contributing

The skill is the folder `skills/moex-presentation`: `SKILL.md`, brand, visual and authoring references, brand and example assets, and four small commands. Copying that folder into a skills folder is a working install, so nothing in it may depend on a file outside it. The rest of the repository is documentation (`README.md`, `docs/`), development tooling (`dev/`) and GitHub configuration (`.github/`).

## What the skill is and is not

The agent designs free HTML/CSS. The runtime owns only the desktop canvas and navigation. There is no typed-slide compiler, composition picker, narrative planner, scoring pipeline or mobile renderer, and none should be added while introducing a new design. The deck map in `references/deck-structure.md` is a private thinking step for the designing agent: keep it free of required files, schemas, slide-type lists and pipeline stages.

Inside the skill folder:

- `assets/`: minimal shell and runtime, official brand files, fictional visual examples. `frames.css` is the default starter stylesheet of atoms (frames, pills, numerals, type scale), not a layout catalog.
- `references/`: brand rules, deck structure, visual language and authoring details; the atlases are inspectable example HTML. `slide-craft.md` is a list of review questions: keep it free of scores, weights and pass thresholds. `frame-system.md` documents the optional stylesheet: its measurements are an HTML adaptation and must not be presented as brand rules or made mandatory.
- `scripts/`: `new-deck`, standalone `build`, desktop `verify`, environment `doctor`. `scripts/lib/composition.mjs` holds the verifier's composition and baseline observations. They are diagnostics in the same sense as the small-text and overlap heuristics: they describe a place to inspect, never fail a run, never add up to a score and never prescribe a layout. Add an observation only for a defect demonstrated on a real deck, calibrate it against the bundled atlases so accepted examples stay quiet, and keep its wording a question the designer can settle on the rendered slide.
Outside it, in `dev/`:

- `dev/tests/`: behaviour and regression tests for those helpers.
- `dev/evals/`: fictional comparison and transfer tasks for judging design changes. They are never referenced from `SKILL.md`.
- `dev/check.mjs`, `dev/check-package.mjs`, `dev/examples.py`: the commands behind `npm run check`, `pack:check` and `examples`.
- `dev/pack-offline.py`: `npm run pack:offline`, the release archive for computers without network access. It is the only command in the repository that downloads anything: the pinned `playwright-core` from npm.

Add executable helpers only for repeated mechanical work. Keep the tools free of side effects: no command installs a package, downloads a browser or contacts the network.

## Runtime behaviour to preserve

- A window never enlarges the slide past `--deck-max-width` (1920px); fullscreen, entered with `F`, fills the screen. The limit exists because a canvas stretched over a large monitor turns reading-size type into poster type.
- The window around the canvas takes the background colour of the current slide (`--deck-surround: slide`), so a slide smaller than the window never reads as a card on a page; a deck may fix a colour instead, and print stays white.
- Wheel navigation responds on the first event. A 90 ms filter drops duplicate events of one burst in the same direction; a reversal responds immediately.
- The progress navigation is one clickable segment per slide with fixed insets and its own accent colour. Decks already delivered embed their own copy of the runtime, so a runtime change never alters them.

## Checks

Run `npm run check`. Browser tests find Playwright the same way the verifier does; set `MOEX_BROWSER_RUNTIME` to name a package and `MOEX_REQUIRE_BROWSER=1` so that missing browser tests fail instead of being skipped. `npm run pack:check` lists what the skill folder contains and rejects development files in it, Markdown links that leave the folder or point nowhere, and local paths anywhere in the repository.

Test the affected authoring flow in a temporary workspace outside the skill. After a substantial change of design guidance, run a realistic independent task from `dev/evals/` and inspect its output against the references. Repair demonstrated problems; passing tests is not evidence of good visual design. Keep raw comparisons when an evaluation reveals a regression.

## Public content

Keep examples fictional. Never commit user decks, screenshots containing client facts, working reports, local paths or backups. Example PNGs are rendered from the atlases in `references/` at 1920×1080 and stored as 256-colour PNGs. After changing an atlas or `assets/*.css`, regenerate them and the README demo with `npm run examples` (Python 3 with Pillow; a development tool in `dev/`) instead of exporting images by hand: the command keeps every flat colour exact, where an ordinary reduction to 256 colours tints backgrounds. `npm run examples:check` reports images that no longer match their atlas.

## Releasing

1. Update `version` in `package.json` and the entry in `CHANGELOG.md`.
2. `npm run release:check` with `MOEX_REQUIRE_BROWSER=1`.
3. Tag `vX.Y.Z`, push the tag and publish a release. `npm run pack` zips the skill folder as `moex-presentation.zip`, with `moex-presentation/` as its top folder; `npm run pack:offline` builds `moex-presentation-offline.zip`: the same folder with `playwright-core` in `.runtime`, so that `verify` works on a computer without network access. Attach both to the release.
