import type { GeneratedPage } from "./workbook-generator";
import type { Intro, PageContent } from "./workbook-page";
import type { QuestionPackage } from "./question-package";
import { printedWorkbookQuestion } from "./workbook-maya-operation";
import type { BookIssue } from "./workbook-quality";
import { exampleTaken, methodIntro, numbersOf, pairKey } from "./workbook-intro-examples";
import { termsIntro, TERMS } from "./workbook-terms";
import { TWO_WAYS_LEVELS, twoWaysByKind, twoWaysMethods } from "./workbook-two-ways";

export { writtenTwoWaysProblem } from "./workbook-two-ways";

export const ENFORCED_LEVELS: ReadonlySet<number> = TWO_WAYS_LEVELS;
const TEACHING = new Set(["worked-example", "watch-one"]);

interface Ledger { methods: Set<string>; words: Set<string>; taught: Set<string> }
const emptyLedger = (): Ledger => ({ methods: new Set(), words: new Set(), taught: new Set() });
type Asked = { n: number; text: string; templateId: string | null; operation: QuestionPackage["operation"]; level: number };

function needs(ledger: Ledger, slot: string, asked: readonly Asked[], taken: readonly (readonly number[])[]): { strips: Intro[]; reasons: string[]; noPair: Asked[]; noExample: Asked[] } {
  const strips: Intro[] = [], reasons: string[] = [], noPair: Asked[] = [], noExample: Asked[] = [];
  if (slot === "solve-it-two-ways") for (const q of asked) {
    const pair = twoWaysMethods(q);
    if (!pair && twoWaysByKind(q)) noPair.push(q);
    if (!pair || ledger.methods.has(pairKey(pair))) continue;
    const strip = methodIntro(pair, numbersOf(q.text), taken);
    if (!strip) { noExample.push(q); continue; }
    strips.push(strip);
    ledger.methods.add(pairKey(pair));
    reasons.push(`question ${q.n} names "${pair[0]}" and "${pair[1]}" before the book shows them`);
  }
  const missing = TERMS.filter((t) => !ledger.words.has(t.id) && !ledger.taught.has(t.taughtBy) && asked.some((q) => t.pattern.test(q.text)));
  if (missing.length) {
    strips.push(termsIntro(missing));
    for (const t of missing) ledger.words.add(t.id);
    reasons.push(`a question uses ${missing.map((t) => `"${t.term}"`).join(", ")} before the book teaches it`);
  }
  return { strips, reasons, noPair, noExample };
}

export function introIssues(pages: readonly GeneratedPage[], levels: ReadonlySet<number> = ENFORCED_LEVELS): BookIssue[] {
  if (!pages.some((p) => p.type === "cover")) return [];
  if (!pages.some((p) => p.content?.kind === "day" && levels.has(p.content.level))) return [];
  const ledger = emptyLedger();
  const issues: BookIssue[] = [];
  const taken = pages.flatMap((p) => p.questions.flatMap((q) => (q.package ? [numbersOf(q.package.text)] : [])));
  for (const p of [...pages].sort((a, b) => a.number - b.number)) {
    const c = p.content;
    if (c?.kind !== "day") continue;
    c.blocks.forEach((b, i) => {
      const asked = b.items.flatMap((n) => { const q = p.questions.find((x) => x.number === n)?.package; return q ? [{ ...q, n }] : []; });
      const keys = new Set(b.slot === "solve-it-two-ways" ? asked.flatMap((q) => { const pair = twoWaysMethods(q); return pair ? [pairKey(pair)] : []; }) : []);
      const unused = (b.intro ?? []).filter((s) => s.kind === "methods" && (!s.ids.some((id) => keys.has(id)) || (s.question !== undefined && exampleTaken(s.question, taken))));
      for (const intro of b.intro ?? []) if (!unused.includes(intro)) for (const id of intro.ids) (intro.kind === "methods" ? ledger.methods : ledger.words).add(id);
      if (b.step && TEACHING.has(b.slot)) ledger.taught.add(b.step);
      if (!levels.has(c.level)) return;
      const { strips, reasons, noPair, noExample } = needs(ledger, b.slot, asked, taken);
      for (const q of noExample) issues.push({ page: p.number, kind: "coverage", reason: `question ${q.n} names two methods, but every worked example of them is a task the book asks ("${q.text}")` });
      const replace = strips.some((s) => s.kind === "methods") ? unused : [];
      for (const intro of unused) if (!replace.includes(intro)) for (const id of intro.ids) ledger.methods.add(id);
      for (const q of noPair) issues.push({ page: p.number, kind: "coverage", reason: `question ${q.n} asks for 2 ways but has no two methods of its kind ("${q.text}")` });
      if (strips.length) issues.push({ page: p.number, kind: "intro", reason: reasons.join("; "), fix: { block: i, intro: strips, ...(replace.length ? { drop: replace.flatMap((s) => s.ids) } : {}) } });
    });
  }
  return issues;
}

export interface PlannedWork {
  number: number;
  slots: readonly { layoutSlot: number; place: string | null; contract?: unknown }[];
  layout: { slots: readonly { slot: string; part: number }[] } | null;
  page: { parts: readonly { step?: { skill: string; step: number } | null }[] };
}

const planned = new WeakMap<object, { layoutSlot: number; intro: Intro }[]>();

export function withPlanned<C extends PageContent | null>(content: C, work: object, keep: readonly number[]): C {
  if (content?.kind !== "day") return content;
  for (const p of planned.get(work) ?? []) {
    const block = content.blocks[keep.indexOf(p.layoutSlot)];
    if (block) block.intro = [...(block.intro ?? []), p.intro];
  }
  return content;
}

export function planIntros<W extends PlannedWork>(work: readonly W[], level: number, packageOf: (w: W, slot: W["slots"][number]) => QuestionPackage | null): void {
  if (!ENFORCED_LEVELS.has(level)) { for (const w of work) planned.delete(w); return; }
  const ledger = emptyLedger();
  const taken = work.flatMap((w) => w.slots.flatMap((s) => { const q = packageOf(w, s); return q ? [numbersOf(q.text)] : []; }));
  for (const w of [...work].sort((a, b) => a.number - b.number)) {
    planned.delete(w);
    for (const [k, x] of (w.layout?.slots ?? []).entries()) {
      const step = w.page.parts[x.part]?.step;
      if (step && TEACHING.has(x.slot)) ledger.taught.add(`${step.skill}#${step.step}`);
      if (!ENFORCED_LEVELS.has(level)) continue;
      const slots = w.slots.filter((s) => s.layoutSlot === k);
      const guess: Asked = { n: 1, text: "47 + 28 = ?", templateId: null, operation: null, level };
      const asked = slots.flatMap((s, n) => { const q = packageOf(w, s); return q ? [{ ...q, n: n + 1 }] : x.slot === "solve-it-two-ways" ? [guess] : []; });
      const strips = needs(ledger, x.slot, asked, taken).strips.filter((t) => t.kind === "methods");
      if (strips.length) planned.set(w, [...(planned.get(w) ?? []), ...strips.map((intro) => ({ layoutSlot: k, intro }))]);
    }
  }
}

export function newIntroGaps(before: readonly GeneratedPage[], after: readonly GeneratedPage[]): BookIssue[] {
  const printed = (pages: readonly GeneratedPage[]) => pages.map((p) => ({ ...p, questions: p.questions.map((q) => ({ ...q, package: q.package ? printedWorkbookQuestion(q.package) : null })) }));
  const keys = (i: BookIssue) => i.fix ? i.fix.intro.flatMap((s) => s.ids).map((id) => `${i.page}|${i.kind}|${id}`) : [`${i.page}|${i.kind}|${i.reason}`];
  const old = new Set(introIssues(printed(before)).flatMap(keys));
  return introIssues(printed(after)).filter((i) => keys(i).some((k) => !old.has(k)));
}

export function withIntros(content: PageContent | null, issues: readonly BookIssue[]): PageContent | null {
  if (content?.kind !== "day") return content;
  for (const issue of issues) {
    const block = issue.fix ? content.blocks[issue.fix.block] : undefined;
    const drop = issue.fix?.drop ?? [];
    if (issue.fix && block) block.intro = [...(block.intro ?? []).filter((s) => !s.ids.some((id) => drop.includes(id))), ...issue.fix.intro];
  }
  return content;
}
