# UNI-178 · Workbook Generator v2 Page Design Variations

Shareable side-by-side comparison page: [`index.html`](./index.html)

## Scope & Constraints Checked

Every variation renders the **exact same invented Level 3 content** (`Leo Park`, `Workbook 4 · 10 days`, `Topic 3-4 · Multiplying by 6`) at true US Letter coordinates (`612 × 792 pt`, matching `PAPER` and `PRINT_RULES` in `src/lib/workbook-v2/contract.ts`):

- **Pages included in every variation:**
  1. Front cover (colour — the only page using colour)
  2. Inside front cover (black, white & greyscale — 10-day plan, How each day works, and optional `DC5` switch-time note slot)
  3. Example sheet + Day 1 time log (front/odd page — worked example labelled `'Solution'`, header `Time [ : ] to [ : ]` per `UNI-299`, 2×3 column stacks using full width & height)
  4. Practice sheet + repeat attempt mark (back/even page — mirrored `1.25 in` spine zone on the right, outer bottom-left QR, 16 aligned fluency items across 2 full-width columns, footer `Level 3 · Page 14 · #2` per `UNI-144`)
  5. Word sheet (front/odd page — 3 invented word problems with dedicated `Work` box strictly outside every answer's reach, aligned `Answer` column, and printed unit outside the answer area)
- **Hard print & scan constraints satisfied by all 4 variations:**
  - `1.25 in` (`90 pt`) spine zone completely clear on both odd (left) and even (right) pages
  - `≥ 0.5 in` (`36 pt`) top, bottom, and outer margins
  - `44 × 44 pt` QR code in the outer bottom corner + 4 L-shaped corner scan marks
  - Answer areas `≥ 72 × 42 pt`, aligned in columns, with work space outside the `PRINT_RULES.reach` envelope (`19.2 pt` left, `28.8 pt` right, `9.6 pt` top/bottom)
  - Black, white, and non-marking greyscale only on inside pages; zero true/false, tick-box, or circle-the-answer items
  - Interactive toggle + side-by-side strip showing **both with and without answer boxes** so the `UNI-145` physical run result applies directly

## The 4 Labelled Variations

| Variation | Visual Identity | Best Strength | Main Trade-off |
| --- | --- | --- | --- |
| **A · Editorial Grid** *(Recommended)* | Warm Swiss / Unica Native — hairline dividers, soft grey left-bar `'Solution'`, pill header time log, subtle footer `#2` pill, grainy Unica cover | Calm, unmistakably Unica, lowest scan noise, scales cleanly from Level 1 to Level 9, trivial in `page.typ` | Less visual boxing on individual questions than B |
| **B · Studio Notebook** | Rounded problem cards, solid black circular item badges, inverted black `'SOLUTION'` tab, colour-block geometric cover | Clear individual item boundaries for younger learners (Levels 1–3) | Extra strokes on dense 16-item practice pages; cards feel younger at Grades 7–9 |
| **C · Open Paper** | Minimal textbook restraint — horizontal rules only, airy `'Solution'` band, oversized level numeral cover | Lowest toner usage and cleanest scan signal | Less containment on word problems; quieter cover |
| **D · Structured Band** | Solid-ink topic code chip, two-column split `'Solution'`, faint non-marking dot grid in work boxes, charcoal-band cover | Strongest visual anchors; light work dot grid helps kids align digits | Heavier ink/toner on cover & header; slightly more intense for early grades |

## Recommendation for V3 (`UNI-181`)

**Choose Variation A (Editorial Grid)** as the v2 workbook visual system, with one optional borrow from **Variation D**: a faint non-marking grey dot grid (`#E4E4E7`, `14–18 pt` pitch) inside word-sheet `Work` boxes so children line up place values neatly without adding any ink near the answer crops.

### Open Decisions for Savar & Cedric in `UNI-181`

1. Confirm **Variation A** (or pick another / hybrid tweaks, e.g. D's light work-box dot grid).
2. Apply the **with vs. without answer boxes** and **20 vs. 10 image-px crop margin** result once `UNI-145` completes.
