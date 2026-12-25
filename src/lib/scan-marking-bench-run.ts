import { createClient } from "@supabase/supabase-js";
import { openRouterClient, type OpenRouterProvider } from "@/lib/ai-openrouter";
import type { Database } from "@/lib/database";
import { MARKING_MAX_DISPATCHES, runScanMarking, type MarkingClientFactory, type MarkingFrame, type MarkingStore } from "@/lib/scan-marking";
import type { BenchCall, BenchPage, BenchRecord } from "@/lib/scan-marking-bench";
import { scanMarkingStore } from "@/lib/scan-marking-store";
import type { TimeLogReading } from "@/lib/scan-marking-time-log";
import { expectedItems, firstObservation, type Observation } from "@/lib/scan-observation";
import { scanGreyRaster, zoomScanAnswerReach } from "@/lib/scan-photo-image";
import type { PublishPayload } from "@/lib/workbook-v2-publish/types";

export interface Candidate { name: string; model: string; endpoint: string; inputPerMillion: number; outputPerMillion: number }
export interface BenchBook { payload: PublishPayload; pages: Record<string, unknown>[]; questions: Record<string, unknown>[]; parent: string }

const PHOTO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RESERVED_INPUT_TOKENS = 25_000, RESERVED_OUTPUT_TOKENS = 4096;
export class BudgetStop extends Error {}
export class LocalBudget {
  private held = 0;
  constructor(readonly capUsd: number, public spentUsd: number) {}
  reserve(c: Candidate): number {
    const hold = (RESERVED_INPUT_TOKENS * c.inputPerMillion + RESERVED_OUTPUT_TOKENS * c.outputPerMillion) / 1e6;
    if (!(hold >= 0) || this.spentUsd + this.held + hold > this.capUsd) throw new BudgetStop(`the local cap of USD ${this.capUsd} would be passed`);
    this.held += hold;
    return hold;
  }
  settle(hold: number, costUsd: number | null) { this.held -= hold; this.spentUsd += costUsd ?? hold; }
}

export function benchRoute({ endpoint }: Candidate): OpenRouterProvider {
  if (/^google/.test(endpoint)) throw Error("Google endpoints are not allowed for marking");
  return { only: [endpoint], order: [endpoint], allow_fallbacks: false, require_parameters: true, ignore: [`${endpoint}/flex`, `${endpoint}/priority`] };
}

const usageNumber = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
export function liveClient(candidate: Candidate, apiKey: string, budget: LocalBudget, calls: BenchCall[], keep: (content: string) => void, base: typeof globalThis.fetch = globalThis.fetch): MarkingClientFactory {
  return (beforeAttempt) => {
    let cost: number | null = null;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const hold = budget.reserve(candidate), started = performance.now();
      const call: BenchCall = { ms: 0, status: 0, costUsd: null, inputTokens: null, outputTokens: null, provider: null, error: null };
      calls.push(call);
      try {
        const response = await base(input, init), text = await response.text();
        call.status = response.status;
        const data = (() => { try { return JSON.parse(text); } catch { return null; } })();
        call.costUsd = usageNumber(data?.usage?.cost) ?? (response.ok ? null : 0);
        call.inputTokens = usageNumber(data?.usage?.prompt_tokens);
        call.outputTokens = usageNumber(data?.usage?.completion_tokens);
        call.provider = typeof data?.provider === "string" ? data.provider : null;
        const problem = data?.error ?? data?.choices?.[0]?.error;
        if (problem) call.error = String(problem.metadata?.raw ?? problem.message ?? problem.code).slice(0, 300);
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content === "string") keep(content);
        cost = call.costUsd === null ? null : Math.ceil(call.costUsd * 1e6);
        return new Response(text, { status: response.status, headers: response.headers });
      } catch (error) {
        call.error = error instanceof Error ? error.message.slice(0, 300) : "failed";
        throw error;
      } finally {
        call.ms = Math.round(performance.now() - started);
        budget.settle(hold, call.costUsd);
      }
    };
    const client = openRouterClient({ apiKey, model: candidate.model, provider: benchRoute(candidate), feature: "marking", fetch, onRequest: beforeAttempt });
    return { client, costMicros: () => cost };
  };
}
export const replayClient = (model: string, content: string): MarkingClientFactory => () => ({ client: { model, json: async () => JSON.parse(content) }, costMicros: () => 0 });

export function oracleOutput(page: BenchPage) {
  const read = (item: string, region: string, text: string | null, verdict?: string) => ({ item, region, text, state: text === null ? "uncertain" : text === "" ? "blank" : "written", issue: text === null ? "unreadable" : null, verdict: verdict ?? null, reason: null });
  return { readings: [
    ...page.items.flatMap((item, n) => item.regions.map((r, k) => read(`i${n + 1}`, `r${n + 1}${k ? `-${k + 1}` : ""}`, r.text, r.verdict))),
    ...(page.time ? [read("c1", "c1-1", page.time.start), read("c1", "c1-2", page.time.finish)] : []),
  ] };
}

function publishedStore(book: BenchBook, page: BenchPage, image: Uint8Array): Pick<MarkingStore, "frame" | "image" | "cropReach" | "greyRaster"> {
  const { payload, parent } = book, printed = book.pages[page.page - 1], { id, childId, printedRevision } = payload.workbook;
  const items = payload.itemAnswers.filter(a => a.pageNumber === page.page);
  const db = createClient<Database>("https://scan-bench.invalid", "no-key", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.includes("/storage/v1/")) return new Response(new Uint8Array(image));
    if (url.pathname.endsWith("/workbook_item_answers")) return Response.json(items.map(a => ({
      parent_id: parent, child_id: childId, workbook_id: id, page_id: printed.id, page_number: page.page, printed_revision: printedRevision, item_id: a.itemId, question_number: a.questionNumber,
      sheet_id: a.sheetId, attempt: a.attempt, snapshot_id: a.snapshotId, parts: a.parts, unit: a.unit, answer_kind: a.answerKind, answer_value: a.answerValue, accepted_forms: a.acceptedForms, shape: a.shape, params: a.params,
    })), { headers: { "Content-Range": `*/${items.length}` } });
    if (!url.pathname.endsWith("/rpc/scan_marking_command") || JSON.parse(String(init?.body)).p_action !== "frame") throw Error(`the benchmark has no database: ${url.pathname}`);
    return Response.json({ generator: "v2", questions: book.questions.filter(q => q.page_id === printed.id), page: { ...printed, printed_revision: printedRevision },
      photo: { workbook_id: id, page_id: printed.id, child_id: childId, printed_revision: printedRevision }, calibration: { state: "ready", lease_token: "bench", result: page.calibration } });
  } } });
  return scanMarkingStore(db);
}

function legacyStore(page: BenchPage, image: Uint8Array): Pick<MarkingStore, "frame" | "image" | "cropReach" | "greyRaster"> {
  const frame = { parentId: "bench", childId: "bench-child", photo: PHOTO, workbookId: "bench-book", printedRevision: "bench-print", pageId: page.id, pageNumber: page.page, ready: true,
    contentBounds: { x: 60, y: 60, width: 1155, height: 1530 }, questions: page.questions } as unknown as MarkingFrame;
  return { frame: async () => frame, image: async () => image, cropReach: zoomScanAnswerReach, greyRaster: scanGreyRaster };
}

export async function readPage(book: BenchBook, page: BenchPage, image: Uint8Array, first: MarkingClientFactory, second?: MarkingClientFactory): Promise<Pick<BenchRecord, "status" | "observations" | "timeLog">> {
  const source = page.source === "v2" ? publishedStore(book, page, image) : legacyStore(page, image);
  const parent = page.source === "v2" ? book.parent : "bench";
  let observations: Observation[] = [], timeLog: TimeLogReading | null = null, dispatches = 0;
  const store: MarkingStore = {
    frame: ref => source.frame(ref), image: ref => source.image(ref), cropReach: source.cropReach, greyRaster: source.greyRaster,
    claim: async (ref, token, frame) => ({ token, extraction: null, items: expectedItems(frame).map(expected => ({ expected, observation: firstObservation(expected, ref.photo), originalEvent: null, eventId: null, at: "2000-01-01T00:00:00.000Z", model: null, prompt: null })) }),
    admit: async (_ref, _token, _model, role) => !role && ++dispatches > MARKING_MAX_DISPATCHES ? "attempts" : { dispatch: String(dispatches) },
    settle: async () => {}, defer: async () => "pending", pause: async () => {},
    extract: async (_ref, _token, read, _model, _escalation, log) => { observations = read; timeLog = log ?? null; return true; },
    apply: async () => true, finish: async () => true, publish: async () => 0, effective: async () => [],
  };
  const status = await runScanMarking(store, { parent, photo: PHOTO }, "bench", first, () => "2000-01-01T00:00:00.000Z", second ? { escalate: second } : {});
  return { status, observations, timeLog };
}

export async function truthOf(book: BenchBook, page: BenchPage, image: Uint8Array): Promise<{ marks: Observation[]; last: Observation[] }> {
  const perfect = (p: BenchPage) => readPage(book, p, image, replayClient("oracle", JSON.stringify(oracleOutput(p))));
  const { observations, timeLog, status } = await perfect(page);
  if (observations.length !== page.items.length) throw Error(`${page.id}: ${observations.length} answers were marked, ${page.items.length} were written (${status})`);
  page.items.forEach((item, n) => {
    const got = observations[n], leftToPerson = item.regions.some(r => r.text === null) || got.regions.some(r => r.issue === "method-form" || r.issue === "alignment");
    if (!leftToPerson && got.result === null) throw Error(`${page.id} question ${item.number}: ${JSON.stringify(item)} has no mark: ${JSON.stringify(got.regions)}`);
  });
  if (page.time && (!timeLog || (timeLog as TimeLogReading).state !== (page.time.start === "" ? "blank" : "read"))) throw Error(`${page.id}: the time box truth ${JSON.stringify(page.time)} is not read`);
  const last = page.items.map(item => ({ ...item, regions: item.regions.map(r => ({ ...r, text: r.last ?? r.text })) }));
  return { marks: observations, last: (await perfect({ ...page, items: last })).observations };
}
