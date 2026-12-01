# Design Prototyping & Founder Review Workflow

Choose the review surface by what you are prototyping so Savar and Cedric can leave visual feedback that any agent (Claude Code, Codex, Antigravity) can read directly via MCP.

## 1. Non-website, print & visual exploration -> FigJam + Figma MCP

Use **FigJam** and the official **Figma MCP** (`https://mcp.figma.com/mcp`) for anything that is not a live website route: workbook pages, covers, worked examples, brand directions, emails, flows, and multi-option side-by-side comparisons.

### Steps
1. **Export movable frames:** Render clean individual high-res PNGs (one file per variation/page kind, e.g. `C1-cover.png`, `E-kumon-carry-example.png`) into a local folder outside the repo (such as `~/unica-reference/<topic>-figjam-frames/`) so founders can drag variations freely beside reference photos on FigJam.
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

## Completion Criteria
- Every off-site/print prototype hands founders individual drag-and-drop PNGs (not only one monolithic sheet) when FigJam review is requested, and every next round accounts for every sticky note, unresolved comment, and freehand mark seen in `get_figjam` (including node screenshots) and `get_comments`.
- Every live web UI review round accounts for every unresolved thread returned by `list_toolbar_threads` before requesting re-review.
