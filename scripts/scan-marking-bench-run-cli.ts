import { appendFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { BenchCall, BenchRecord, BenchSet } from "@/lib/scan-marking-bench";
import { BudgetStop, liveClient, LocalBudget, oracleOutput, readPage, replayClient, truthOf, type BenchBook, type Candidate } from "@/lib/scan-marking-bench-run";
import type { MarkingClientFactory } from "@/lib/scan-marking";
import { sha256 } from "@/lib/workbook-v2/hash";
import { PARENT, rowsOf } from "@/lib/workbook-v2-publish/publish.fixtures";
import candidates from "../data/scan-marking-bench-candidates.json";

const { values: o } = parseArgs({ options: {
  photos: { type: "string" }, set: { type: "string" }, results: { type: "string" }, first: { type: "string" }, second: { type: "string" }, repeats: { type: "string", default: "1" },
  cap: { type: "string" }, "key-file": { type: "string" }, "dry-run": { type: "boolean", default: false }, "retry-failed": { type: "boolean", default: false }, at: { type: "string", default: "4" }, pages: { type: "string" },
} });
if (!o.photos || !o.set || !o.results || !o.first) throw Error("usage: scan-marking-bench.mjs run --photos DIR --set screen|confirm|again --results FILE.jsonl --first NAME[,NAME] [--second NAME] [--repeats N] --cap USD --key-file FILE | --dry-run");
const folder = resolve(o.photos), results = resolve(o.results), dry = o["dry-run"];
const set: BenchSet = JSON.parse(await readFile(join(folder, `${o.set}.json`), "utf8"));
const payload: BenchBook["payload"] = JSON.parse(await readFile(join(folder, set.workbook), "utf8")), rows = rowsOf(payload, PARENT);
const book: BenchBook = { payload, parent: PARENT, pages: rows.workbook_pages, questions: rows.workbook_questions };
const named = (name: string): Candidate => candidates.find(c => c.name === name) ?? (() => { throw Error(`unknown candidate ${name}`); })();

const done: BenchRecord[] = (await readFile(results, "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line));
const spent = done.reduce((sum, r) => sum + (r.second ? r.secondCalls : r.calls).reduce((s, c) => s + (c.costUsd ?? 0.05), 0), 0);
const cap = Number(o.cap ?? (dry ? 1000 : NaN));
if (!(cap > 0) || (!dry && cap > 15)) throw Error("give a cap of at most USD 15 with --cap");
const budget = new LocalBudget(cap, dry ? 0 : spent), key = dry ? "dry-run" : (await readFile(o["key-file"]!, "utf8")).trim();

const wanted = o.pages?.split(","), images = new Map<string, Uint8Array>();
for (const page of set.pages) {
  const image = new Uint8Array(await readFile(join(folder, page.image)));
  if (sha256(image) !== page.sha256) throw Error(`${page.id} changed after it was made`);
  images.set(page.id, image);
}
if (dry) for (const page of set.pages) await truthOf(book, page, images.get(page.id)!);

const perfect = (page: BenchSet["pages"][number]): typeof globalThis.fetch => async (_input, init) => {
  const body = JSON.parse(String(init?.body));
  if (body.provider.allow_fallbacks !== false || body.provider.only.length !== 1) throw Error("the endpoint is not pinned");
  return Response.json({ provider: "dry-run", choices: [{ finish_reason: "stop", message: { content: JSON.stringify(oracleOutput(page)) } }], usage: { cost: 0, prompt_tokens: Math.round(String(init?.body).length / 1000), completion_tokens: 1 } });
};

type Job = { page: BenchSet["pages"][number]; repeat: number; first: Candidate; prior?: BenchRecord };
const failed = (r: BenchRecord) => r.content === null || (r.second !== null && r.secondCalls.some(c => c.status !== 200 || c.error !== null));
const second = o.second ? named(o.second) : null, jobs: Job[] = [];
for (const first of o.first.split(",").map(named)) for (let repeat = 1; repeat <= Number(o.repeats); repeat++) for (const page of set.pages) {
  if (wanted && !wanted.includes(page.id)) continue;
  const matches = (r: BenchRecord, other: string | null) => r.page === page.id && r.sha256 === page.sha256 && r.repeat === repeat && r.first === first.name && r.second === other;
  const old = done.filter(r => matches(r, second?.name ?? null));
  if (old.length && (!o["retry-failed"] || old.some(r => !failed(r)))) continue;
  const prior = second ? done.find(r => matches(r, null) && r.content !== null) : undefined;
  if (second && !prior) continue;
  jobs.push({ page, repeat, first, prior });
}
process.stdout.write(`${jobs.length} readings to do, USD ${spent.toFixed(4)} spent before, cap USD ${cap}\n`);

let stop: string | null = null, count = 0;
async function work() {
  for (let job = jobs.shift(); job && !stop; job = jobs.shift()) {
    const { page, repeat, first, prior } = job, calls: BenchCall[] = [], secondCalls: BenchCall[] = [], base = dry ? perfect(page) : undefined;
    let content = prior?.content ?? null;
    const live = (c: Candidate, to: BenchCall[], keep: (text: string) => void): MarkingClientFactory => liveClient(c, key, budget, to, keep, base);
    const read = await readPage(book, page, images.get(page.id)!, prior ? replayClient(first.model, prior.content!) : live(first, calls, text => { content = text; }), second ? live(second, secondCalls, () => {}) : undefined)
      .catch((error: unknown) => ({ status: error instanceof Error ? error.message : "failed", observations: [], timeLog: null }));
    if (calls.concat(secondCalls).some(c => c.error?.includes("local cap"))) stop = "the local cap was reached";
    const record: BenchRecord = { page: page.id, sha256: page.sha256, repeat, first: first.name, second: second?.name ?? null, ...read, calls: prior?.calls ?? calls, secondCalls, content: read.status === "pending" ? null : content, at: new Date().toISOString() };
    await appendFile(results, JSON.stringify(record) + "\n");
    const last = (second ? secondCalls : calls).at(-1);
    process.stdout.write(`${++count} ${first.name}${second ? ` + ${second.name}` : ""} ${page.id} #${repeat} ${read.status} ${last ? `${last.ms} ms ${last.provider ?? "-"} ${last.error ?? ""}` : "no call"} total USD ${budget.spentUsd.toFixed(4)}\n`);
    if (budget.spentUsd + 0.02 > cap) stop = "the local cap was reached";
  }
}
try { await Promise.all(Array.from({ length: Number(o.at) }, work)); }
catch (error) { if (!(error instanceof BudgetStop)) throw error; stop = error.message; }
process.stdout.write(`${stop ?? "finished"}: USD ${budget.spentUsd.toFixed(4)} spent in all\n`);
