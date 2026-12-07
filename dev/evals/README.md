# Development-only forward evaluation

This corpus is for maintainers: it is never referenced from `SKILL.md` and lives outside the skill folder, so it is not installed with the skill. These are evaluation tasks, not extra runtime instructions or mandatory slide layouts.

For a substantial revision, freeze the previous version of the skill. Run the same task with the old and candidate versions in separate fresh contexts. Supply only the task, exact source and version-specific resources; do not supply audit conclusions or a desired visual answer. Keep output directories isolated. Record the actual model/runtime when available; do not infer a model benchmark from one agent run.

## Core task

Create four MOEX slides from `pilot.md`, preserving all wording and slide boundaries. The audience is executives, first in a live discussion and later reading independently in an ordinary 1600×768 window. Every slide must remain recognisably fictional. Deliver standalone HTML, inspect every full-size/window image and repair concrete defects. No new imagery is required.

Compare the full sequences, not a selected winning cover. Keep raw artifacts, any repairs and source-check results. Inspect focus, readable scale, meaningful visual relationships, coherent changes in emphasis, source fidelity, brand and mechanics separately. Report concrete differences and regressions; never turn automated checks or one preference into a beauty score or universal quality claim.

## Transfer tasks

`holdout.md` provides the qualitative process and long-heading task used alongside an isolated one-sentence edit. Keep its facts and slide boundaries fixed.

`complex.md` supplies twelve fictional tasks: roadmap, accountability, RACI, swimlanes, dependencies, architecture, waterfall, portfolio, queue, decision tree, scenarios and metrics. For queue/scenario/metric revisions, compare the dominant point against the previous design: added bands, weak column contrast or speculative arrows can reduce clarity even when mechanics pass. Current reference images contain the reviewed revisions; retain earlier evaluation artifacts separately.

- Dense analysis: an 8-column status matrix with distinct ready, clarify, blocked and not-applicable states; preserve all cells and legend meanings in a normal window.
- No numbers: explain a conditional review process without inventing percentages, durations, rankings or a quantitative funnel.
- Local edit: change one supplied sentence in an accepted deck, preserve every other slide and the existing composition/navigation.
- Long Russian copy: use a supplied long heading and qualifications; preserve wording and fit through composition before shrinking important text.
- Raw material: a draft deck where several parallel subjects answer the same questions, followed by a long flat list and a roster; the user says it is overloaded with text. Compare the deck maps before the layouts: are the parallel slides a series, is anything cut by item count, are numbers still inside their sentences, and are unrequested title or boundary changes reported instead of applied? Run it once as approved content and once as raw material.

- Redesign of an accepted deck: take a finished fictional deck with open typography, a full-field slide, a typographic cover and one working table, and ask for it to be moved to the frame system with the text unchanged. Run the verifier with `--baseline`. Compare pairs before reading the report: did the order, titles and rank of every text survive; did any condition leave its block; is any sentence cut into a bold lead and a muted tail; did the full-field and typographic slides keep their character; does red still mean one thing; what vanished from every slide. Then check that every printed observation was either fixed or named in the delivery note. A candidate that turns the deck into a wall of frames fails this task even when all technical checks pass.

Use task-specific approved fixtures for transfer tasks. Do not silently treat unrun cases as passed. Select cases according to the change; rotate topics to detect imitation of the core example. Meaning and mechanics must hold even when visual preferences differ.

Automated regression coverage lives in `dev/tests/`: short facts/negations and numeric boundaries, zero source coverage, keyboard/wheel/click navigation, resize, clipping, overlap and small-text diagnostics, input preservation and standalone resources, plus composition and baseline observations (frame walls, shared silhouettes, empty surfaces, red accents, phrases cut by styling, changed order, titles, rank and grouping).
