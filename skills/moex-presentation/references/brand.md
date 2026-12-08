# MOEX brand for HTML

Source: **Брендбук MOEX 2026, V02/2026**, 83 pages. Page numbers below are PDF pages. The brand book itself is not part of the skill; this is the extract that matters for HTML decks. When the user supplies a newer brand book, follow it and say where it differs.

## Identity (pp. 8–27)

- Use the supplied official SVG lockup. Do not reconstruct, distort, rotate, recolour or add effects to the logo. Keep clear space equal to one fifth of its height (p. 10). Use the appropriate supplied inverse version on a dark surface, with adequate contrast.
- HTML uses **Inter SemiBold** for headings/emphasis and **Inter Regular** for body text (p. 24). The Arial exception is explicitly for PPTX (pp. 24, 51), not HTML. Fonts are bundled locally.
- The canonical screen tokens are in `assets/deck.css`. Primary: Red `#FF0508`, White `#FFFFFF` (p. 26). Supporting: Beige `#F3EBDD`, Bronze `#DCBF9A`, Light Grey `#F2F2F2`, Silver `#BFBFBF`, Dark Grey `#33373B` (p. 27). Beige changed from the older `#EEE7DC`.
- Beige/light grey are surfaces; dark grey is the primary text colour. Bronze/silver also describe materials in 3D. Additional chart/status colours must have a meaningful distinction and visible labels; they are not new brand colours.
- The progress navigation has its own red (`#e32636` in `assets/deck.css`), separate from the brand Red. Leave navigation as it is during composition work, and never recolour it in a deck that is already accepted.

## Presentation principles (pp. 47–52)

Use a modular grid for coherent margins, alignment and proportions. The brand examples include image-led and typographic covers (p. 48), charts/tables/maps (p. 49), and framed or open numbered groups (p. 50). They do not impose one composition for every slide. Card counts, title placement and takeaway banners are not universal brand requirements. The default HTML starting system, modelled on the framed-group examples, is described in [frame-system.md](frame-system.md); its measurements are an adaptation for the 1920×1080 canvas, not brand rules.

Page 47 instructs corporate authors to use ready PPTX layouts. This skill produces an HTML adaptation of the visual principles under the user's HTML contract; do not claim that an HTML file is the official PPTX template or change the requested output format.

Names (p. 52): `MOEX` in uppercase Latin; site `moex.com` or `MOEX.COM`. The short company name is `ПАО Московская Биржа` without quotation marks; ordinary textual mention is `Московская биржа`. Preserve approved copy and flag substantive conflicts instead of silently rewriting it.

## Images and icons (pp. 28–45)

Prefer relevant supplied official assets. Their role is to reinforce an already understandable subject, not introduce a new promise or make every slide decorative. The skill bundles only the logo and the fonts; 3D images and icons come from the user's project when it has an official library. Do not copy client material into the skill folder.

For 3D, preserve the supplied material, perspective and lighting. The 60/30/10 guidance on p. 29 concerns a 3D scene and allows exceptions; it is not a slide-wide colour quota. Scene guidance on pp. 37–41 favours clear focus, a few large forms and appropriate contrast, and rejects visual conflict with the content. Avoid adding artificial shadows beneath floating objects.

Official icons share stroke thickness, rounded ends/corners and coherent geometry (pp. 44–45). Use suitable supplied vectors; do not substitute a random stock icon set. Missing image assets are not a blocker: communicate through type, data and diagrams.
