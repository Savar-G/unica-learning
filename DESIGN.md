# DESIGN.md - Unica Learning

Irreducible visual, surface, and copy judgment rules for **Unica Learning** (`unicalearning.com`). Read CSS tokens from `src/ds/styles/warm.css` and `src/ds/styles/parent-type.css`, components from `src/ds/`, and approved factual claims from `docs/facts.md`. Automated guardrails (`scripts/policy-guard.mjs`) enforce Pagewise/competitor/schema/copy bans, parent `font-weight <= 500`, and white-on-accent/sun contrast.

## 1. Visual Aesthetic & Precedence

- **Warm, tactile, real-product aesthetic (D-034):** Light-mode `Geist` + `Geist Mono`, warm paper neutrals, and real product proof (sample workbooks, reports, Leah/Kai sample data); never stock photos posing as UI, cartoon mascots, purple AI palettes, sparkle icons, dark hero gradients, or glowing mockups.
- **CSS precedence:** Every active page runs inside `[data-look="warm"]` (`src/ds/styles/warm.css`), which overrides legacy Primer tokens in `src/ds/styles/base.css`. Never copy `:root` hex values, serif fonts, `999px` pill buttons, or black grid rails from `base.css`.
- **Unbroken white marketing canvas (D-036):** Keep marketing pages on `#ffffff` with no alternating grey bands so the left orange pencil thread connects sections continuously.
- **Grainy gradient fields (`var(--noise)` + `--g1`–`--g4`):** Use only in contained signature panels (hero workbook panel, featured pricing card wash, comparison Unica column, closing/footer backdrop, report level band, child test break pane).
- **LCP & reduced motion:** Keep hero entrance pure CSS (no JS wait for LCP). Under `@media (prefers-reduced-motion: reduce)`, disable all transitions/animations and render final states immediately.

## 2. The 4 Product Surfaces (+ Email)

Never mix visual patterns across surface boundaries:

- **Marketing (`src/app/(site)`):** Wrap in `<UnicaRoot>`. Flat `--card` (`4px` radius, `20px` colour corner square on step/duty cards); `6px` controls; `18px` review cards. Primary CTAs are real `<a href="/start">` links.
- **Parent App (`/account`, `.pd-shell`):** Primary white cards (`20px` radius + `--pd-shadow`); quiet secondary panels (`--soft`, `1px var(--line)`, `10px` radius); `1040px` centred column; `248px` white sidebar (`<900px`: sticky header + bottom bar, max 5 items + `More`). Typography strictly `300/400/500`.
- **Child Surfaces (`/test`, `/tutor`):** `100dvh` no-scroll split screen; `12–16px` radii; every tap target `>= 44px` (`52–56px` primary buttons); `3px solid var(--sky)` `:focus-visible`. Portrait tablet keeps whiteboard `>= 360px` tall. Desk stays behind 4-digit parent PIN.
- **Admin (`/admin`, `.adm-root`):** Flat `1px var(--line)`, `8px` radius, spacing scale `4/8/12/16/24/32/48px`, `1240px` max width, global `"Show test families"` switch (off by default). Plain English everywhere; raw IDs/JSON inside closed `"Technical details"`.
- **Parent Email (D-122, `src/lib/email-brand.ts`):** `600px` single-column white layout, text wordmark + orange square, one dark CTA where actionable, `"Thank you, The Unica Learning team"`, business address, reason for email, and CASL unsubscribe where applicable. Never include private child drawings in emails.

## 3. Binding Brand, Copy & Proof Rules

All factual claims must come from `docs/facts.md`.

- **Posture & naming (D-012, D-056):** Present as a real product; never `"pilot"`, `"beta"`, or `"test"` wording for the program. In headlines, kickers, ads, and social posts, call Unica **"a personalized math learning program"**, not `"workbooks"` (`"workbook"` names the mailed paper book in body copy).
- **No invented proof (D-338):** Never use ratings, review counts, family counts, press logos, outcome percentages, or invented testimonials. Proof is sample pages, `/sample-report`, transparent price, free assessment, first month free, and cancel anytime. Only exception: the home Parent Reviews strip (exact approved words, `"…"` for cuts, role label only, no names/stars/photos).
- **Outcome claims (D-323):** Allowed only when computed by code from the child's test and real plan pace (`src/lib/progress-preview.ts`) and accompanied by how it was counted. Never invent results or dates.
- **Competitors (D-064, D-074, D-152):** Outside `/resources` and `/blog`, compare against categories only (learning centres, private tutors, online practice apps) using cited category facts (e.g., BC learning centres list about $170–$220/subject/month, D-114). Unica works alongside school (never position against school). Inside `/resources` and `/blog`, named competitors require cited, dated facts from their own pages, no disparagement, no outcome claims, and no logos/testimonials.
- **Founders (D-060, D-146):** No founder names on the home page (`"two students"` is allowed). Savar Gupta and Cedric Tanafranca appear on `/our-story` and founder-signed emails only.
- **AI Teaching Assistant (D-150, D-172, D-293):** Use `"AI Teaching Assistant"` (name `"Maya"` allowed). Describe as a shared whiteboard where Maya explains and draws step-by-step and the child answers. Never advertise `"voice call"` in new copy (see `docs/facts.md`).
- **Offer & delivery (D-144, D-306):** Offer is `"First month free"` starting on confirmed home delivery of Book 1 (charged day 30, 7-day reminder, cancel anytime). Never promise delivery dates.
- **Device note (D-134, D-157):** Place `"Your child takes the test on a laptop or tablet."` under every `"Take free assessment"` button **except** the hero and nav.
- **Privacy, providers & plain language (D-055, D-082, D-084, D-119):** Card details stay on the payment provider; child drawings stay in private storage; family deletion retains only an anonymized test copy. Provider names (Stripe, Supabase, OpenRouter, etc.) appear **only** in `/privacy`; `/privacy` and `/terms` stay `noindex`. Use the child's name rather than gendered pronouns in generic templates; never expose ticket numbers, decision IDs, file paths, feature flags, or raw hashes in customer or admin copy.
