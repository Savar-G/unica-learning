import { adminSession } from "@/lib/admin-store";
import { applyReviewAction, MOST_ACTION_BYTES, parseReviewAction } from "@/lib/workbook-v2-review/actions";
import { loadSheetReview } from "@/lib/workbook-v2-review/load";
import { reviewerName, sheetReviewDeps } from "@/lib/workbook-v2-review/server";

// UNI-268: one sheet of the bank on the sheet review page. 404 for everyone who is not an admin, and for a sheet that
// no level has.
//
// GET opens the sheet as the page does and answers how long it took (docs/workbook-v2-sheet-review.md, "Open time"):
// { httpStatus, sheetId, revision, cache, pages, imageBytes, payloadBytes, totalMs, parts }. It draws the pages when the
// cache does not have them, and writes nothing else. The page images themselves load from their signed links.
//
// POST writes one action (actions.ts): { action: "comment", revision, body, seed?, side? }, { action: "resolve",
// commentId } or { action: "decide", revision, inputs, decision, note?, request } (inputs: the hash of the pages shown; request: a key that stays the same on a retry). The reviewer is the signed-in admin, never a name in
// the body. Answers { ok: true, ... }; 400 for a bad body, 403 for another origin, 409 with { ok: false, error } for a
// refusal in plain words (another revision, a retired sheet, a comment resolved already), 503 without the database.

export const maxDuration = 60;

const notFound = () => new Response("Not found", { status: 404 });

export async function GET(_request: Request, ctx: RouteContext<"/api/admin/bank/sheets/[sheetId]/review">) {
  if (!(await adminSession())) return notFound();
  const { sheetId } = await ctx.params;
  const deps = sheetReviewDeps();
  if (!deps) return Response.json({ ok: false, error: "The bank is not available right now." }, { status: 503 });
  const loaded = await loadSheetReview(deps, sheetId);
  if (loaded.status === "not-found") return notFound();
  const { view, drawn, timing } = loaded;
  const body = {
    httpStatus: 200, sheetId, revision: view.header.revision, cache: drawn.cache, problem: drawn.problem,
    pages: drawn.pages.length, imageBytes: drawn.pages.reduce((sum, p) => sum + p.bytes, 0), payloadBytes: 0, ...timing,
  };
  // The size of the answer itself, counted with its own digits: a second pass settles the count.
  body.payloadBytes = Buffer.byteLength(JSON.stringify(body));
  body.payloadBytes = Buffer.byteLength(JSON.stringify(body));
  return Response.json(body, { headers: { "cache-control": "no-store", "server-timing": `total;dur=${timing.totalMs}, render;dur=${timing.parts.renderMs}` } });
}

export async function POST(request: Request, ctx: RouteContext<"/api/admin/bank/sheets/[sheetId]/review">) {
  const admin = await adminSession();
  if (!admin) return notFound();
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  const { sheetId } = await ctx.params;
  const text = await request.text();
  let raw: unknown = null;
  try { raw = Buffer.byteLength(text) <= MOST_ACTION_BYTES ? JSON.parse(text) : null; } catch { raw = null; }
  const parsed = parseReviewAction(raw);
  if (!parsed.ok) return Response.json({ ok: false, error: parsed.error }, { status: 400 });
  const deps = sheetReviewDeps();
  if (!deps) return Response.json({ ok: false, error: "Saving is not available right now. Try again soon." }, { status: 503 });
  try {
    const result = await applyReviewAction(deps, sheetId, parsed.action, await reviewerName(admin.userId, admin.email));
    if (result.status === "unknown-sheet") return notFound();
    if (result.status === "refused") return Response.json({ ok: false, error: result.problem }, { status: 409 });
    return Response.json({ ok: true, ...result.detail });
  } catch (e) {
    console.error("[sheet review] save failed", parsed.action.action, e instanceof Error ? e.message : String(e));
    return Response.json({ ok: false, error: "Could not save. Try again." }, { status: 503 });
  }
}
