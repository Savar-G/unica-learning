import { parseBankAction } from "@/lib/admin-bank-check";
import { adminSession } from "@/lib/admin-store";
import { bankRenderer } from "@/lib/workbook-v2-bank/admin-renderer";
import { checkLevel, checkSheet, levelDraft, sheetStep } from "@/lib/workbook-v2-bank/bank-check";
import { freezeLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { bankServerStore } from "@/lib/workbook-v2-bank/server";

// UNI-270: the bank check and the freeze of Workbooks > Bank check. Body { action: "check", levelId, sheets } runs one
// step of a check on the working copy: `sheets` null is the level step (every check that draws nothing, on every sheet),
// and 1 to 10 sheets of one topic in a row are drawn with every seed (checkSheet). The page runs a whole level as the
// level step and then one request for each topic, so no request draws more than one topic (10 sheets) and each stays
// inside maxDuration. Body { action: "freeze", levelId } runs freezeLevel, the freeze of the command line's freezeBank
// plus bank_freeze_level, which checks every approval again and writes the snapshot in one transaction or nothing; a
// freeze that runs out of time writes nothing. Answers { ok: true, ... }, { ok: false, problems } (422), or
// { ok: false, error } (400, 404 for an unknown level, 503); 404 for everyone who is not an admin, 403 from another origin.
export const maxDuration = 300;

const MOST_BODY_CHARS = 4096;
const problemAnswer = (problems: string[]) => Response.json({ ok: false, problems }, { status: 422 });

export async function POST(request: Request) {
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  const text = await request.text();
  let body: unknown = null;
  try { body = text.length <= MOST_BODY_CHARS ? JSON.parse(text) : null; } catch { body = null; }
  const parsed = parseBankAction(body);
  if (!parsed.ok) return Response.json({ ok: false, error: parsed.error }, { status: 400 });
  const { action } = parsed;
  const store = bankServerStore();
  if (!store) return Response.json({ ok: false, error: "The bank is not available right now. Try again soon." }, { status: 503 });
  try {
    if (action.action === "freeze") {
      const frozen = await freezeLevel(store, action.levelId, { renderer: await bankRenderer(), frozenBy: admin.email });
      if (!frozen.ok) return problemAnswer(frozen.problems);
      return Response.json({ ok: true, version: frozen.version, capacity: frozen.capacity, warnings: frozen.warnings });
    }
    const draft = levelDraft(await store.readLevel(action.levelId));
    if (!draft) return Response.json({ ok: false, error: "There is no such level." }, { status: 404 });
    if (action.sheets === null) return Response.json({ ok: true, ...checkLevel(draft) });
    const step = sheetStep(draft, action.sheets);
    if (!step.ok) return Response.json({ ok: false, error: step.problem }, { status: 400 });
    return Response.json({ ok: true, ...(await checkSheet(draft, step.step, await bankRenderer())) });
  } catch (e) {
    console.error("[bank-check]", action.action, e instanceof Error ? e.message : String(e));
    return Response.json({ ok: false, error: `The ${action.action === "freeze" ? "freeze" : "check"} stopped before it ended. Nothing was saved. Try again.` }, { status: 503 });
  }
}
