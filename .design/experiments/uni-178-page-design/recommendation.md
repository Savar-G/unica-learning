# UNI-178 · Workbook Generator v2 Page Design Prototype (5 Covers + 9 Inside Directions)

Interactive standalone prototype: [`index.html`](./index.html) (URL-state synced via `?page=&mode=&variant=&boxes=&guides=`, floating bottom `←`/`→` variant switcher, 1:1 click/keyboard zoom, With/Without answer boxes toggle, and 1.25" spine & answer-reach guide overlay).

## Part 1 · Front Covers (5 Variations, Colour — Built From Our Live Cover)

| Code | Name | Relationship to Today's Cover |
| --- | --- | --- |
| **C1** | **Current Original** | Faithful reproduction of our exact live cover (`workbook-template.ts` / `workbook-template-css.ts`): crisp white paper, 3×3 colour grid (`#FFD23F`, `#3366F0`, `#FF6A3D`, `#16A06A`, `#B8B3AA`), Geist Light title + yellow highlight, and two 1.5px black-bordered cards (`Made from...` + `From Leo's plan`). |
| **C2** | **Warm Peach + Spine Band** | Evolves C1 with Leah's soft warm-peach card (`#FFF5EF` / `#D95326` border, orange square bullets) and a decorative yellow/orange binding-edge stripe so books feel collectible on a shelf. |
| **C3** | **Bauhaus 3×3 Grid Poster** | Scales our signature 3×3 colour mark into a full-width architectural poster grid framing `Level 3`, `Made for Leo`, and the yellow-highlighted title. |
| **C4** | **Series Edition (Edge Tab)** | Keeps crisp white restraint, adds a colour-coded right-edge level tab (`Level 3 = Sky Blue`) and a clean two-column lower editorial index. |
| **C5** | **Split Colour-Block Poster** | Boldest departure: crisp white upper title colliding with a full-width `#FFD23F` sunflower bottom block, colour footer tabs, and an overlapping framed plan card. |

## Part 2 · Inside Pages (9 Directions, B&W + Non-Marking Grey)

All 9 render the **exact same invented Level 3 content** (`Leo`, `Workbook 4 · 10 days`, `Topic 3-4 · Multiplying by 6`) at true US Letter geometry (`612 × 792 pt`) and satisfy every v2 print & scan rule (`1.25"` spine zone, `≥ 0.5"` margins, outer bottom QR, 4 corner marks, aligned answer columns, work space outside reach, printed units `≥ 28.8 pt` past answer right edge, zero tick-box/true-false/circle items):

| Code | Direction | Core Structural Approach |
| --- | --- | --- |
| **A** | Editorial Grid | Warm Swiss hairlines, soft-grey left-bar `Solution`, pill header time log, subtle `#2` pill. |
| **B** | Studio Notebook | Rounded problem cards, solid circular numbers, inverted black `SOLUTION` tab. |
| **C** | Open Paper | Minimal horizontal rules only, maximum whitespace, lowest toner. |
| **D** | Structured Band | Solid black `3-4` chip, 2-column split `Solution`, faint work-box dot grid. |
| **E** | **Kumon-Inspired Classic** *(New)* | Signature ruled multi-cell header bar (`3-4` \| `Multiplying by 6` \| `TIME`), double-ruled bracketed `Solution` with horizontal `→` steps, `(1)` numbering, pure open pencil calculation space. |
| **F** | Dotted Graph / Muji Pad *(New)* | Precision non-marking grey grid in every work area + tabular micro-label header strip. |
| **G** | Left-Rail Margin Index *(New)* | Dedicated 36pt vertical index rail anchoring topic code and oversized `01–16` numbers. |
| **H** | Split-Zone Focus *(New)* | Soft grey (`#F4F4F5`) for reading/prompts vs pure white (`#FFFFFF`) for writing zones — zero heavy borders. |
| **I** | Classic Textbook (Serif) *(New)* | Editorial serif headings & stories, tabular math numerals, double-rule `Solution`. |

## Teaching & Carry-Scaffold Rules Captured From Review (For `UNI-181` & `B5`)

1. **Stepped `Solution` for carrying (per `UNI-180`):** Show Step 1 (multiply ones, write ones digit, write carried digit **above the top tens digit**) `→` Step 2 (multiply tens, **then add the carried digit**). Never bury the carry as a tiny unmarked digit.
2. **Generous carry headroom (`30 pt` / `~0.42 in`):** Every vertical stack must reserve at least `28–32 pt` of clear white space directly above the top number (`templates.ts` currently leaves only `14 pt`, which collides with dividers/problems above).
3. **Fading carry-box scaffold on first-intro sheets only:** On the very first sheet introducing carrying, show a faint dashed carry box (`← carry`) above the tens digit on the first 2 guided problems, followed by a plain-English transition note (*"Now the carry box is gone. Keep writing your carry above the tens when you need one — some problems won't have a carry, so keep an eye out."*) and open `30 pt` headroom on the remaining items (including a no-carry problem so the child actively checks!). All later practice sheets omit carry boxes.
4. **"Why it works" conceptual bridge note on brand-new topics:** On the first sheet introducing a new operation (e.g., 2-digit × 1-digit starting with `× 2` and `× 3`), include a dead-simple side-by-side bridge note connecting to what the child already knows (e.g., `34 + 34 = 68` beside `34 × 2 = 68`: *"Multiplying by 2 is the same as adding the number twice. The answers are the same."*).

## Top Picks to Shortlist for `UNI-181` (V3)

- **Covers:** **C1 (Current Original)** if you want zero risk and pure restraint; **C2 (Warm Peach + Spine Band)** or **C4 (Series Edition)** if you want subtle evolution that makes levels feel collectible.
- **Inside pages:** Shortlist **A (Editorial Grid)**, **E (Kumon-Inspired Classic)**, and **F (Dotted Graph / Muji Pad)** — or combine them (for example, **E's** crisp ruled header bar + `(1)` numbering with **F's** faint non-marking work grid on word problems and column stacks!).
