import { parseBankAction } from "@/lib/admin-bank-check";
import { adminSession } from "@/lib/admin-store";
import { bankRenderer } from "@/lib/workbook-v2-bank/admin-renderer";
import { checkLevel, checkSheet, copyToken, levelDraft, sheetStep } from "@/lib/workbook-v2-bank/bank-check";
import { freezeLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { bankServerStore } from "@/lib/workbook-v2-bank/server";
import type { BankStore, SnapshotMeta } from "@/lib/workbook-v2-bank/types";

// UNI-270: the bank check and the freeze of Workbooks > Bank check. Body { action: "check", levelId, copyVersion, sheets }
// runs one step of a check on the working copy: `sheets` null is the level step (every check that draws nothing, on every
// sheet), and 1 to 10 sheets of one topic in a row are drawn with every seed (checkSheet). The page runs a whole level as
// the level step and then one request for each topic, so no request draws more than one topic (10 sheets) and each stays
// inside maxDuration. Every step names `copyVersion`, the token of the working copy that the page read its sheets from
// (copyToken, a hash of every row), and a step refuses (409) when the rows changed since, so the steps of one check all
// read the same rows. Body { action: "freeze", levelId, copyVersion, version } runs freezeLevel, the freeze of the command
// line's freezeBank plus bank_freeze_level_v2, which checks every approval again and writes the snapshot in one transaction
// or nothing. It refuses, before it draws, rows with another token than `copyVersion`, so it saves only the copy that was
// checked. `levelName` is the level name that the admin confirmed, from the same row as the token: the freeze refuses
// when the level has another name. `version` is the next version that the page showed: the freeze refuses any other, so
// a retry cannot save a second version. When a freeze stops with no answer, the route reads the versions again. A freeze
// that stopped before its write says "nothing was saved" (or that another request froze the version already), and never
// "recovered". After the write was sent (the save may commit later), it says the save ended only when the saved version
// holds the content hash that this request wrote, by this admin, and an absent version is "not confirmed", never "not saved". Answers { ok: true, ... }, { ok: false, problems } (422), or { ok: false, error } (400, 404 for an
// unknown level, 409, 503); 404 for everyone who is not an admin, 403 from another origin.
export const maxDuration = 300;

const MOST_BODY_CHARS = 4096;
const problemAnswer = (problems: string[]) => Response.json({ ok: false, problems }, { status: 422 });
const errorAnswer = (error: string, status: number) => Response.json({ ok: false, error }, { status });
const NOT_SAVED = "The freeze stopped before it saved anything, so nothing was saved. Try again.";

/**
 * After a freeze that stopped with no answer: what the bank shows of `version` now, never guessed. `sent` is the content
 * hash that this request wrote, or null when it stopped before the write. Only a request that sent its write can say
 * that the save ended, and a save that was sent can still commit after this read.
 */
async function afterLostFreeze(store: BankStore, levelId: string, version: number, person: string, sent: string | null): Promise<Response> {
  let saved: SnapshotMeta | undefined;
  try {
    saved = (await store.readSnapshots(levelId)).find((s) => s.version === version);
  } catch (e) {
    console.error("[bank-check] read after a lost freeze failed", e instanceof Error ? e.message : String(e));
    if (sent === null) return errorAnswer(NOT_SAVED, 503);
    return errorAnswer(`The freeze stopped before it ended, and the bank could not be read to see if version ${version} was saved. Reload the page to see the frozen versions before you try again.`, 503);
  }
  if (sent === null) {
    if (!saved) return errorAnswer(NOT_SAVED, 503);
    return errorAnswer(`This freeze stopped before it saved anything. The level was already frozen as version ${version} by another request (${saved.frozen_by}). Reload the page.`, 409);
  }
  if (!saved) return errorAnswer(`The freeze stopped before it ended, and the bank does not show version ${version} now. The save is not confirmed: it can still end. Reload the page to see the frozen versions before you try again.`, 503);
  if (saved.content_hash !== sent || saved.frozen_by !== person) return errorAnswer(`The freeze stopped before it ended, and version ${version} was saved by another freeze (${saved.frozen_by}). Reload the page.`, 409);
  return Response.json({ ok: true, version, recovered: true });
}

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
  if (!store) return errorAnswer("The bank is not available right now. Try again soon.", 503);
  if (action.action === "freeze") {
    const sent = { hash: null as string | null };
    try {
      const frozen = await freezeLevel(store, action.levelId, {
        renderer: await bankRenderer(), frozenBy: admin.email, expectedVersion: action.version, expectedCopy: action.copyVersion, expectedName: action.levelName, onWrite: (hash) => { sent.hash = hash; },
      });
      if (!frozen.ok) return problemAnswer(frozen.problems);
      return Response.json({ ok: true, version: frozen.version, capacity: frozen.capacity, warnings: frozen.warnings });
    } catch (e) {
      console.error("[bank-check] freeze", e instanceof Error ? e.message : String(e));
      return afterLostFreeze(store, action.levelId, action.version, admin.email.trim(), sent.hash);
    }
  }
  try {
    const rows = await store.readLevel(action.levelId);
    const draft = levelDraft(rows);
    if (!draft) return errorAnswer("There is no such level.", 404);
    if (copyToken(rows) !== action.copyVersion) return errorAnswer("The level changed since the check started. Reload the page and start the check again.", 409);
    if (action.sheets === null) return Response.json({ ok: true, ...checkLevel(draft) });
    const step = sheetStep(draft, action.sheets);
    if (!step.ok) return errorAnswer(step.problem, 400);
    return Response.json({ ok: true, ...(await checkSheet(draft, step.step, await bankRenderer())) });
  } catch (e) {
    console.error("[bank-check] check", e instanceof Error ? e.message : String(e));
    return errorAnswer("The check stopped before it ended. A check saves nothing. Try again.", 503);
  }
}
