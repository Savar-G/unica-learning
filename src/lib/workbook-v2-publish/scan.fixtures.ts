import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { ScanCalibrationResult } from "@/lib/scan-crops";
import { markingAiClient } from "@/lib/scan-marking-ai";
import { runScanMarking } from "@/lib/scan-marking";
import { scanMarkingStore } from "@/lib/scan-marking-store";
import type { ExpectedItem, Observation } from "@/lib/scan-observation";
import { pagePixels, type PageModel } from "@/lib/workbook-v2/contract";
import { drawnPages, rowsOf, PARENT } from "./publish.fixtures";
import type { PublishPayload } from "./types";

type MarkRow = { id: string; expected: ExpectedItem; observation: Observation; original_event: null; event_id: null; evidence_at: string; model: null; prompt: null };
type Alias = { item: string; region: string; kind: string; box: { x: number; y: number; width: number; height: number }; reach: unknown };

/**
 * The answer that the page shows at a box: the drawn page model of the published page (found by its QR code and its items)
 * names the item and part whose answer area holds the centre of the box. The published regions are never read, so a
 * swap of two published boxes reads the other question's answer.
 */
function answerAt(payload: PublishPayload, number: number, handwriting: ReadonlyMap<string, string>): (box: Alias["box"]) => string | null {
  const page = payload.pages[number - 1];
  const items = payload.itemAnswers.filter(a => a.pageNumber === number);
  const ids = new Set(items.map(a => a.itemId));
  const matches = drawnPages.filter(m => m.qr.endsWith(page.qrToken) && m.regions.some(r => r.role === "answer")
    && m.regions.filter(r => r.role === "answer").every(r => r.item !== null && ids.has(r.item)));
  const model = matches.at(-1);
  if (!model) throw Error(`no drawn page model for page ${number}`);
  // Two publications of a module can share ids and QR texts. A page drawn again with the same layout is fine; another layout
  // would read this page's answers with the wrong areas, so stop.
  const layout = (m: PageModel) => JSON.stringify(m.regions.filter(r => r.role === "answer").map(r => [r.item, r.part, r.rect]));
  if (matches.some(m => layout(m) !== layout(model))) throw Error(`two drawn page models with other answer areas match page ${number}`);
  const areas = model.regions.filter(r => r.role === "answer").map(r => ({ item: r.item, part: r.part, box: pagePixels(r.rect, model.size, page.printContract.coordinates.image) }));
  return (box) => {
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const found = areas.filter(a => x >= a.box.x && x <= a.box.x + a.box.width && y >= a.box.y && y <= a.box.y + a.box.height);
    if (found.length !== 1) return null;
    const item = items.find(a => a.itemId === found[0].item);
    const part = item?.parts.find(p => p.name === found[0].part);
    if (!item || !part) return null;
    return handwriting.get(`${item.itemId}/${part.name}`) ?? part.value;
  };
}

export async function markPublishedPage(payload: PublishPayload, number: number, bytes: Uint8Array, calibration: ScanCalibrationResult,
  { alreadyScored = false, handwriting = new Map(), drawings = new Map() }: {
    alreadyScored?: boolean; handwriting?: ReadonlyMap<string, string>; drawings?: ReadonlyMap<string, string>;
  } = {}) {
  const published = rowsOf(payload, PARENT);
  const page = published.workbook_pages[number - 1];
  const questions = published.workbook_questions.filter(q => q.page_id === page.id);
  const { id, childId, printedRevision } = payload.workbook;
  const items = payload.itemAnswers.filter(a => a.pageNumber === number);
  const read = alreadyScored ? () => null : answerAt(payload, number, handwriting);
  const now = "2026-11-28T20:00:00Z", photo = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const calls: string[] = [], requests: { metadata: Alias[]; content: unknown[]; auth: string | null; serialized: string }[] = [];
  let rows: MarkRow[] = [], extraction: Observation[] = [], timeLog: unknown, events: unknown;
  const db = createClient<Database>("https://scan-conformance.invalid", "synthetic-database-key", {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname.includes("/storage/v1/") && url.pathname.endsWith("-straight.jpg")) return new Response(new Uint8Array(bytes));
      if (url.pathname.endsWith("/workbook_item_answers")) {
        const scope = { parent_id: PARENT, child_id: childId, workbook_id: id, page_id: page.id, page_number: number, printed_revision: printedRevision };
        if (Object.entries(scope).some(([key, value]) => url.searchParams.get(key) !== `eq.${value}`)) throw Error("unscoped item read");
        return Response.json(items.map(a => ({
          ...scope, item_id: a.itemId, question_number: a.questionNumber, sheet_id: a.sheetId, attempt: a.attempt, snapshot_id: a.snapshotId,
          parts: a.parts, unit: a.unit, answer_kind: a.answerKind, answer_value: a.answerValue, accepted_forms: a.acceptedForms,
          shape: a.shape, params: a.params,
        })), { headers: { "Content-Range": `*/${items.length}` } });
      }
      if (!url.pathname.endsWith("/rpc/scan_marking_command")) throw Error(url.pathname);
      const { p_action: action, p_parent: parent, p_photo: photoId, p_token: token, p_data: data } = JSON.parse(String(init?.body));
      calls.push(action);
      if (["frame", "claim", "admit", "extract", "apply"].includes(action) && (parent !== PARENT || photoId !== photo || data.v2 !== true))
        throw Error("unscoped v2 worker");
      switch (action) {
        case "frame": return Response.json({
          generator: "v2", questions, page: { ...page, printed_revision: printedRevision },
          photo: { workbook_id: id, page_id: page.id, child_id: childId, printed_revision: printedRevision },
          calibration: { state: "ready", lease_token: "lease", result: calibration },
        });
        case "claim":
          rows = data.items.map(({ expected, observation }: Pick<MarkRow, "expected" | "observation">, i: number) => ({
            id: String(i + 1), expected,
            observation: alreadyScored ? { ...observation, state: "scored", certainty: "certain", result: "right", resultVersion: 2, readAnswerText: "2",
              regions: expected.scoredRegions.map(regionId => ({ regionId, text: "2", value: "2", certainty: "certain", result: "right" })) } : observation,
            original_event: null, event_id: null, model: null, prompt: null, evidence_at: now,
          }));
          return Response.json({ token, items: rows, extraction: null });
        case "admit": return Response.json({ dispatch: "dispatch" });
        case "extract":
          extraction = data.observations;
          timeLog = data.timeLog;
          return Response.json(true);
        case "apply":
          events = data.events;
          rows = rows.map(row => row.observation.state === "pending"
            ? { ...row, observation: { ...extraction.find(o => o.identity.itemId === row.expected.identity.itemId)!, resultVersion: 2 } }
            : row);
          return Response.json(true);
        case "outbox": return Response.json([]);
        case "effective": return Response.json(data.after == null ? rows : []);
        case "finish": case "settle": case "pause": return Response.json(true);
        default: throw Error(action);
      }
    } },
  });

  const ai = markingAiClient({ SCAN_MARKING_OPENROUTER_API_KEY: "synthetic-scan-key", MAYA_OPENROUTER_API_KEY: "synthetic-maya-key" }, async (_input, init) => {
    const serialized = String(init?.body);
    const request = JSON.parse(serialized);
    const content = request.messages.find((m: { role: string }) => m.role === "user").content;
    const metadata: Alias[] = JSON.parse(content[0].text).items;
    requests.push({ metadata, content, auth: new Headers(init?.headers).get("authorization"), serialized });
    const readings = metadata.map(({ item, region, box, kind }) => {
      const text = item === "c1" ? (region === "c1-1" ? "9:05" : "9:23") : kind === "drawing" ? drawings.get(item) ?? null : read(box);
      return text === null ? { item, region, text, state: "uncertain", issue: "unreadable", verdict: null, reason: null }
        : { item, region, text, state: text === "" ? "blank" : "written", issue: null, verdict: null, reason: null };
    });
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ readings }) } }], usage: { cost: 0.01 } });
  });
  const status = await runScanMarking(scanMarkingStore(db), { parent: PARENT, photo }, "lease", ai, () => now);
  return { status, rows, requests, timeLog, events, calls };
}
