# Design Prototyping & Founder Review Workflow

Choose the review surface by what you are prototyping so Savar and Cedric can leave visual feedback that any agent (Claude Code, Codex, Antigravity) can read directly via MCP.

## 1. Non-website, print & visual exploration -> FigJam + Figma MCP

Use **FigJam** and the official **Figma MCP** (`https://mcp.figma.com/mcp`) for anything that is not a live website route: workbook pages, covers, worked examples, brand directions, emails, flows, and multi-option side-by-side comparisons.

### Steps
1. **Build frames on the board:** Put each variation on the FigJam board as its own native frame (816 by 1056 for a page) with `use_figma`, in a labeled section, so founders can move frames and pin comments on exact elements. Name frames by variation and page kind (e.g. `C5-b1`, `Carry-a`). Export PNGs only when someone asks for files.
2. **Collect feedback on FigJam:** Founders review on the board using sticky notes, pinned comments, and freehand marks.
3. **Read feedback via MCP:** When given a FigJam link, read the board directly with:
   - `get_figjam` — reads sections, sticky notes, shapes, connectors, and node screenshots (inspect screenshots for freehand marks and sketches).
   - `get_comments` — reads pinned comment threads, replies, and reactions.
   - `use_figma` — writes structured sticky notes or layout updates back when asked.
4. **Iterate & close:** Produce the next round addressing every sticky note, pinned comment, and freehand mark; once approved, fold the chosen rules into code/docs and keep throwaway prototypes out of `main` (`.agents/skills/prototype/SKILL.md`).

### MCP Setup Reference
- **Claude Code:** `claude plugin install figma@claude-plugins-official`
- **Codex:** `codex mcp add figma --url https://mcp.figma.com/mcp`

## 2. Live web UI prototyping -> Vercel Preview + Toolbar Comments + Vercel MCP

Use **Vercel Preview deployments**, **Vercel Toolbar Comments**, and the official **Vercel MCP** for live Next.js routes (marketing pages, parent dashboard, child test/desk, admin tools).

### Steps
1. **Deploy one preview per review round:** Run `npx vercel@latest deploy --scope unica-learning` once the branch is ready for review (respect the Vercel Hobby ~100/day deploy cap; never deploy per commit).
2. **Collect feedback on the preview URL:** Founders pin threaded comments directly on live DOM elements using the Vercel Toolbar (included free on Hobby).
3. **Read & resolve feedback via Vercel MCP:**
   - `list_toolbar_threads` — pull all unresolved comments (with element context and screenshots).
   - Patch the code, push/redeploy once for the next review round, reply with `reply_to_toolbar_thread`, and mark resolved with `change_toolbar_thread_resolve_status`.

## 3. Workbook design language and the audit for each new level or topic (D-347)

Every level uses one design language, so every book looks like part of Unica Learning: the same cover, header, note, footer, type, palette and spacing rules (`.design/workbooks/DESIGN.md`). A new level does not get its own look.

A new level, and any new topic or page layout (for example long division, fractions or graphing), gets a founder design audit before it prints for a family, in the same way as the Level 3 audit (UNI-178):
1. Render its new pages from the shared design language with sample content, on the FigJam board.
2. Savar and Cedric comment on each page; the agent makes the next round of variations until the founders pick one page per kind.
3. Fold the picks into `.design/workbooks/DESIGN.md` and the templates, and record the decision in `.design/decisions.md`.
4. A change the audit makes to a shared element (header, note, footer, cover) applies to every level, not only the new one.

## Completion Criteria
- Every off-site/print prototype puts each variation on the board as its own native frame when FigJam review is requested (PNG files only when someone asks for them), and every next round accounts for every sticky note, unresolved comment, and freehand mark seen in `get_figjam` (including node screenshots) and `get_comments`.
- Every live web UI review round accounts for every unresolved thread returned by `list_toolbar_threads` before requesting re-review.
