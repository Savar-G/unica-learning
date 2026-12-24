import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { exactInterval, marksOf, paired, score, type BenchRecord, type BenchSet, type Tally } from "@/lib/scan-marking-bench";
import { truthOf, type BenchBook } from "@/lib/scan-marking-bench-run";
import { PARENT, rowsOf } from "@/lib/workbook-v2-publish/publish.fixtures";

const { values: o } = parseArgs({ options: { photos: { type: "string" }, set: { type: "string" }, results: { type: "string" }, baseline: { type: "string", default: "sonnet-5.5" }, out: { type: "string" }, errors: { type: "boolean", default: false } } });
if (!o.photos || !o.set || !o.results) throw Error("usage: scan-marking-bench.mjs report --photos DIR --set NAME --results FILE.jsonl [--baseline NAME] [--out FILE.json] [--errors]");
const folder = resolve(o.photos), set: BenchSet = JSON.parse(await readFile(join(folder, `${o.set}.json`), "utf8"));
const payload: BenchBook["payload"] = JSON.parse(await readFile(join(folder, set.workbook), "utf8")), rows = rowsOf(payload, PARENT);
const book: BenchBook = { payload, parent: PARENT, pages: rows.workbook_pages, questions: rows.workbook_questions };
const truth = new Map(await Promise.all(set.pages.map(async page => [page.id, await truthOf(book, page, new Uint8Array(await readFile(join(folder, page.image))))] as const)));

const runs = new Map<string, Map<string, BenchRecord>>();
for (const line of (await readFile(resolve(o.results), "utf8")).split("\n").filter(Boolean)) {
  const r: BenchRecord = JSON.parse(line);
  if (!set.pages.some(p => p.id === r.page)) continue;
  const name = r.second ? `${r.first} + ${r.second}` : r.first;
  if (!runs.has(name)) runs.set(name, new Map());
  runs.get(name)!.set(`${r.page}#${r.repeat}`, r);
}
const show = (t: Tally) => `${t.wrong}/${t.of}`, percent = (t: Tally) => { const [low, high] = exactInterval(t); return `${(100 * t.wrong / Math.max(1, t.of)).toFixed(2)}% (${(100 * low).toFixed(2)}-${(100 * high).toFixed(2)})`; };
const baseline = runs.get(o.baseline), base = baseline && marksOf(set, truth, [...baseline.values()]);
const summary = [...runs].map(([name, records]) => {
  const list = [...records.values()], result = score(name, set, truth, list), marks = marksOf(set, truth, list);
  return { ...result, against: base ? { wrong: paired(marks, base), unsure: paired(marks, base, m => m.clear && m.mark === null) } : null };
}).sort((a, b) => a.wrongMarks.wrong / a.wrongMarks.of - b.wrongMarks.wrong / b.wrongMarks.of || a.costPerPage - b.costPerPage);
for (const s of summary) {
  process.stdout.write(`\n${s.passes ? "PASS" : "FAIL"} ${s.name}: ${s.pages} pages (${s.failedPages} failed), ${s.items} answers\n`
    + `  wrong marks ${show(s.wrongMarks)} ${percent(s.wrongMarks)}; on clear answers ${show(s.clearWrong)}; wrong marked right ${show(s.wrongAsRight)}; right marked wrong or blank ${show(s.rightAsWrong)}; marked an unreadable answer ${show(s.guessedUnreadable)}\n`
    + `  misread text ${show(s.misreads)}; unsure ${show(s.unsure)}; unsure on clear answers ${show(s.clearUnsure)} ${percent(s.clearUnsure)}; time box wrong ${show(s.timeWrong)}, unsure ${show(s.timeUnsure)}\n`
    + `  USD ${s.costPerPage.toFixed(5)} a page; ${s.medianSeconds.toFixed(1)} s median, ${s.slowSeconds.toFixed(1)} s slow (95%)`
    + (s.against ? `; against ${o.baseline}: wrong only here ${s.against.wrong.onlyCandidate}, only there ${s.against.wrong.onlyBaseline}, both ${s.against.wrong.both}, p=${s.against.wrong.p.toFixed(3)}` : "") + "\n");
  if (o.errors) for (const e of s.errors) process.stdout.write(`    ${e.page}#${e.repeat} q${e.number} ${e.kind} ${e.case} ${e.condition}: wrote ${JSON.stringify(e.truth)}, read ${JSON.stringify(e.read)}, marked ${e.mark}\n`);
}
if (o.out) await writeFile(resolve(o.out), JSON.stringify(summary, null, 1) + "\n");
