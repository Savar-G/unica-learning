import { adminSession } from "@/lib/admin-store";
import { MOST_EDIT_BYTES, parseSheetEdit, saveSheetEdit } from "@/lib/workbook-v2-review/sheet-edit";
import { sheetReviewDeps } from "@/lib/workbook-v2-review/server";

// UNI-269: the edit form of one sheet on the sheet review page. 404 for everyone who is not an admin, and for a sheet
// that no level has.
//
// POST saves the form (sheet-edit.ts): { version, revision, sides: { front, back }, questions }, checked by the bank
// import's own check (checkDraft) and written as the import writes, each changed item at its next revision. Answers
// { ok: true, revision, questions, unchanged }; 400 for a bad body, 403 for another origin, 409 with
// { ok: false, error, problems } for a refusal in plain words (an invalid limit, a question the solver refuses, a
// level that changed since the form was opened), 503 without the database.

export const maxDuration = 60;

const notFound = () => new Response("Not found", { status: 404 });

export async function POST(request: Request, ctx: RouteContext<"/api/admin/bank/sheets/[sheetId]/edit">) {
  if (!(await adminSession())) return notFound();
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  const { sheetId } = await ctx.params;
  const text = await request.text();
  let raw: unknown = null;
  try { raw = Buffer.byteLength(text) <= MOST_EDIT_BYTES ? JSON.parse(text) : null; } catch { raw = null; }
  const parsed = parseSheetEdit(raw);
  if (!parsed.ok) return Response.json({ ok: false, error: parsed.error }, { status: 400 });
  const deps = sheetReviewDeps();
  if (!deps) return Response.json({ ok: false, error: "Saving is not available right now. Try again soon." }, { status: 503 });
  try {
    const levelId = await deps.comments.levelOfSheet(sheetId);
    if (!levelId) return notFound();
    const result = await saveSheetEdit(deps.bank, levelId, sheetId, parsed.edit);
    if (result.status === "unknown-sheet") return notFound();
    if (result.status === "refused") {
      return Response.json({ ok: false, error: "The edit was not saved. Nothing was written.", problems: result.problems }, { status: 409 });
    }
    const { revision, questions, unchanged } = result;
    return Response.json({ ok: true, revision, questions, unchanged });
  } catch (e) {
    console.error("[sheet edit] save failed", e instanceof Error ? e.message : String(e));
    return Response.json({ ok: false, error: "Could not save. Try again." }, { status: 503 });
  }
}
