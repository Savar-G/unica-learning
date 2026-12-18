# DESIGN.md - Unica Learning

Irreducible visual, surface, accessibility, and copy judgment rules for **Unica Learning** (`unicalearning.com`). Read exact token values from `src/ds/styles/warm.css` and `src/ds/styles/parent-type.css`, factual claims from `docs/facts.md`, print workbook rules from `.design/workbooks/DESIGN.md`, and decision history from `.design/decisions.md`. Automated guardrails (`scripts/policy-guard.mjs`) enforce Pagewise/competitor/schema/copy bans, parent `font-weight <= 500`, and white-on-accent/sun contrast.

## 1. Visual Aesthetic, Color Roles & Typography

- **Warm, tactile, real-product aesthetic (D-034):** Light-mode `Geist` + `Geist Mono`, warm paper neutrals, and real product proof (sample workbooks, reports, Leah/Kai sample data); never stock photos posing as UI, cartoon mascots, purple AI palettes, sparkle icons, dark hero gradients, or glowing mockups.
- **CSS precedence:** Every active page runs inside `[data-look="warm"]` (`src/ds/styles/warm.css`), which overrides legacy Primer tokens in `src/ds/styles/base.css`. Never copy `:root` hex values, serif fonts, `999px` pill buttons, or black grid rails from `base.css`. Never hard-code hex colours or arbitrary spacing when a Warm token exists.
- **Unbroken white marketing canvas (D-036):** Keep marketing pages on `#ffffff` with no alternating grey bands so the left orange pencil thread (`--accent`) connects sections continuously.
- **Semantic colour constraints:**
  - `--accent` / `--tang` (`#ff6a3d`): decorative eyebrow `9px` square, wordmark square, pencil thread, borders, attention indicators only; never place white text on it. Use `--tang-ink` (`#b43d12`, 5.8:1) for white text on orange buttons and `--warn-text` (`#b8410f`) for dark orange text on light surfaces.
  - `--sun` (`#ffc93c`): highlighter strokes and badges with dark `--ink` text only.
  - `--sky` (`#5b8def`): `:focus-visible` outlines, `"ahead"` / `"learning"` states, and Maya board strokes.
  - `--leaf` (`#2fb37a`): `"On grade"` / `"secure"` / `"done"` indicators (use dark green `#146b45` on `#e3f5ec` for body-sized status text to meet WCAG AA).
  - `--paper` (`#fffdf7`): drawn workbook pages only.
  - `--red` (`#e0322b`): red-pen offer strikethrough (`--pen`) and teacher correction marks on sample pages only.
- **Grainy gradient fields (`var(--noise)` + `--g1`–`--g4`):** Use only in contained signature panels (hero workbook panel, featured pricing card wash, comparison Unica column, closing/footer backdrop, report level band, child test break pane).
- **Typography discipline (`src/app/layout.tsx`, `src/ds/styles/parent-type.css`):**
  - `--sans` (`Geist`): marketing H1/H2 use light weight `300`, sentence case, tight tracking (`-0.035em`).
  - `--mono` (`Geist Mono` 400/500): uppercase `12-12.5px` section eyebrows (with `9px` `--accent` square; omitted on Parent Overview), hero facts, metadata.
  - `--pen` (`Caveat` 600): handwritten `"Free"` offer beside struck-out price and red teacher notes on sample pages only.
  - `--kid` (`Gochi Hand` 400): simulated child pencil answers and drawn cover names on sample workbook graphics only.
  - **Parent App weight cap:** strictly `300 / 400 / 500` everywhere inside `.pd-shell` (including buttons, `b`, `strong`, `th`); named items (`16px`, max `500`) never exceed section headings (`20px`, `500`) in size or weight.
- **Elevation:** Marketing cards are flat and lift on hover (`-3px` cards, `-4px` feature tiles, `0 16px 30px -22px rgba(0,0,0,.35)`); product report mockups use `0 24px 48px -28px rgba(0,0,0,.5)`; Parent primary cards use `--pd-shadow`; Admin surfaces are flat with borders by default. Admin exceptions: marking cards use an `inset 3px 0 0 var(--accent)` edge, and the family drawer (`.dash-drawer`) uses `-12px 0 40px rgb(0 0 0 / 0.12)`.
- **Icons:** No icon library. Use the `9px` `--accent` square, typographic marks, simple drawn shapes, and real product images; never decorative AI or sparkle icons.
- **Reuse existing UI primitives first (`src/ds/` & `src/components/`):** `UnicaRoot`, `Logo`, `Button` (`.btn` uses `--btn` `#2b2622`, `6px` radius, `--ink` + `-1px` hover; `.btn.ghost` uses `#fff` + `#d4d4d8` border), `Eyebrow`, `Chip`, `Highlight`, `Section`, `SectionHeader`, `SupportPage`, `ParentShell`, `AdminFrame`, `PageDeck`, `StartLink` / `StartNote`.

## 2. The 4 Product Surfaces (+ Email)

Never mix visual patterns across surface boundaries:

- **Marketing (`src/app/(site)`):** Wrap in `<UnicaRoot>`. `1280px` container (`800px` for `SupportPage`). Flat `--card` (`4px` radius, `20px` colour corner square on step/duty cards); `6px` controls/inputs; `18px` review cards. Primary CTAs are real `<a href="/start">` links (work without JS and in new tabs). Sticky mobile CTA below `700px` hides while `<dialog open>` or `[data-cookie-banner]` is visible.
- **Parent App (`/account`, `.pd-shell`):** Primary white cards (`20px` radius + `--pd-shadow`); quiet secondary panels (`--soft`, `1px var(--line)`, `10px` radius); `1040px` centred column; `248px` white sidebar (`<900px`: sticky header + bottom tab bar, max 5 items + `More`). Typography strictly `300/400/500`.
- **Child Surfaces (`/test`, `/tutor`):** `100dvh` no-scroll split screen (zero scroll at `1440x900`, `1024x768`, `768x1024`; 40% question / 60% whiteboard; portrait tablet stacks with whiteboard `>= 360px` tall); `12–16px` radii; every tap target `>= 44px` (`52–56px` primary buttons); `3px solid var(--sky)` `:focus-visible`. Desk stays behind 4-digit parent PIN and never displays the word `"tutor"`.
- **Admin (`/admin`, `.adm-root`):** Flat `1px var(--line)`, `8px` radius, spacing scale `4/8/12/16/24/32/48px`, `1240px` max width, collapsible sidebar (`<860px`: slide-over drawer behind `56px` top bar), global `"Show test families"` switch (off by default). Sidebar: the wordmark with its orange square, coloured two-tone area icons (`--adm-hue-*` on `--adm-tint-*`, admin chrome only), `"Every day"` / `"Behind the scenes"` sentence-case headings, and a tree for the open area. Only the current page's area opens by default. Plain English everywhere; raw IDs/JSON inside closed `"Technical details"`.
- **Parent Email (D-122, `src/lib/email-brand.ts`):** `600px` single-column white layout, text wordmark + orange square, one dark CTA where actionable, `"Thank you, The Unica Learning team"`, business address, `unicalearning.com`, reason for email, and CASL unsubscribe where applicable. Never include private child drawings in emails.

## 3. Responsive, Motion & Accessibility Contract (WCAG 2.2 AA)

- **Breakpoints:** Mobile-first `375px` to `1440px` (`<700px` phone stacks & sticky mobile bar; `<860px` admin drawer; `<900px` nav collapse, parent bottom bar, board-only Maya video, 2-col `/compare` picker; `<980px` hero stacks).
- **Focus & targets:** Visible `2px` (`3px` on child/page-results views) `--sky` or `--ink` `:focus-visible` outlines on every interactive element; `>= 44px` tap targets on all mobile controls, child test/desk controls, carousel arrows, and page-results markers. Forms focus the first invalid field on error; real product photos carry descriptive `alt` text.
- **Motion & states:** Ease with `--ease` (`cubic-bezier(.2,.8,.2,1)`). The `.hero-c.enter` hero fades up over `0.8s`, with the second text child delayed `0.1s`. The home workbook hero (`.hwb-book`, `hero-workbook.css`) enters over `1s` with `cubic-bezier(.2, .7, .2, 1)`. The `.hero-c .stage` and `.feel::before` grain fields drift `22s` and `26s` (alternate). Hover lifts stay `1-4px`. Disabled controls lower their opacity; placement v2 uses `0.32` on number keys and `0.7` on answer cards. A busy submit button may swap its label for a spinner only with `aria-busy` and an `aria-label` (for example "Saving").
- **LCP & reduced motion:** Keep hero entrance pure CSS (no JS wait for LCP). Under `@media (prefers-reduced-motion: reduce)`, disable all transitions/animations, show final reveal/highlight states immediately, freeze grainy field drift, and pause carousel auto-rotation.

## 4. Binding Brand, Copy & Proof Rules

All factual claims must come from `docs/facts.md`.

- **Posture & naming (D-012, D-056):** Always write **Unica Learning** (`unicalearning.com`); never `"Pagewise"`. Present as a real product; never `"pilot"`, `"beta"`, or `"test"` wording for the program. In headlines, kickers, ads, and social posts, call Unica **"a personalized math learning program"**, not `"workbooks"` (`"workbook"` names the mailed paper book in body copy).
- **No invented proof (D-338):** Never use ratings, review counts, family counts, press logos, outcome percentages, or invented testimonials. Proof is sample pages, `/sample-report`, transparent price, free assessment, first month free, and cancel anytime. Only exception: the home Parent Reviews strip (exact approved words, `"…"` for cuts, role label only, no names/stars/photos/review schema).
- **Outcome claims (D-323):** Allowed only when computed by code from the child's test and real plan pace (`src/lib/progress-preview.ts`) and accompanied by how it was counted. Keep the paper belief: `"We believe paper and pencil build stronger learning."` Never invent results or dates.
- **Competitors (D-064, D-074, D-152):** Outside `/resources` and `/blog`, compare against categories only (learning centres, private tutors, online practice apps) using cited category facts (e.g., BC learning centres list about $170–$220/subject/month, D-114). Unica works alongside school (never position against school). Inside `/resources` and `/blog`, named competitors require cited, dated facts from their own pages, no disparagement, no outcome claims, and no logos/testimonials.
- **Founders (D-060, D-146):** No founder names on the home page (`"two students"` is allowed). Savar Gupta and Cedric Tanafranca appear on `/our-story` and founder-signed emails only.
- **AI Teaching Assistant (D-150, D-172, D-293):** Use `"AI Teaching Assistant"` (name `"Maya"` allowed); never use `"tutor"` in visible child/parent UI. Describe as a shared whiteboard where Maya explains and draws step-by-step and the child answers. Never advertise `"voice call"` in new copy (see `docs/facts.md`).
- **Offer & delivery (D-144, D-306):** Offer is `"First month free"` starting on confirmed home delivery of Book 1 (charged day 30, 7-day reminder, cancel anytime). Never write `"money-back guarantee"`. Never promise delivery dates.
- **Device note (D-134, D-157):** Place `"Your child takes the test on a laptop or tablet."` under every `"Take free assessment"` button **except** the hero and nav.
- **Privacy, providers & plain language (D-055, D-082, D-084, D-119, D-322):** Signup collects parent name, email, phone, and child first name, grade, and curriculum (no postal code). Card details stay on the payment provider; child drawings stay in private storage; family deletion retains only an anonymized test copy. Provider names (Stripe, Supabase, OpenRouter, etc.) appear **only** in `/privacy`; `/privacy` and `/terms` stay `noindex`; never invent a business address. Write `"Kindergarten"` (never `"grade 0"`); use the child's name rather than gendered pronouns in generic templates; learning styles may be named (D-070); never expose ticket numbers, decision IDs, file paths, feature flags, or raw hashes in customer or admin copy.
