import type { AiItem } from "@/lib/workbook-generator-items";
import type { AiClient, AiJsonRequest } from "@/lib/ai-client";
import { fakeAiClient } from "@/lib/ai-client-fake";
import type { SolveRequest, Solver } from "@/lib/workbook-solve-check";

const num = (value: number) => ({
  type: "number", value, numerator: null, denominator: null, whole: null, unit: null, hours: null, minutes: null, period: null, parts: [], text: null,
});
const op = (kind: "add" | "subtract", a: number, b: number) => ({ kind, operands: [num(a), num(b)], expression: null, unit: null, denominator: null, values: [] });

interface Planned {
  numbers?: number[]; name?: string; say?: string;
  operation?: { kind: "add" | "subtract" | "missing-addend"; operands: [number, number] }; figure?: string | null; figureShows?: string | null;
}
interface AskedSlot {
  contract?: { item: AiItem };
  slot: string; place?: string; skills: string[]; formats?: string[] | null; mistakes?: { name: string }[]; numbers?: Record<string, { max: number }>;
  aim?: { skill: string; kind: string }; planned?: Planned; room?: { characters: number };
}

const NAMES = ["Ava", "Ben", "Cal", "Dot", "Eli", "Fay", "Gus", "Hal", "Ivy", "Jo", "Kai", "Liv", "Max", "Ned", "Oli", "Pia", "Quin", "Rex", "Tia", "Uma"];
const hash = (t: string) => [...t].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
const word = (n: number) => `q${(n % 17576).toString(26).split("").map((d) => String.fromCharCode(97 + parseInt(d, 26))).join("")}`;

export function fakeWorkbookItems(r: AiJsonRequest) {
  const text = (r.content[0] as { text: string }).text;
  const asked = JSON.parse(text) as { day?: number; page?: number; slots: AskedSlot[]; examples?: AskedSlot[]; note?: string | null; currentQuestions?: {data: AiItem | null}[] };
  const day = asked.day ?? 1;
  const sums = new Set<string>();
  return {
    items: [...asked.slots, ...(asked.examples ?? [])].map((s, k) => {
      if (s.contract) return s.contract.item;
      const current = asked.currentQuestions?.find(q => q.data?.slot === s.slot)?.data;
      if (current) return { ...current, ...(/apples/i.test(asked.note ?? "") ? { name: "Mia", thing: "apples" } : {}) };
      const seed = hash(`${r.name}|${day}|${asked.page ?? 0}|${s.slot}|${asked.note ?? ""}`);
      const format = s.formats?.[0] ?? "write-number";
      const base = { slot: s.slot, skill: s.skills[0], difficulty: 2, format, numbers: [], places: null, direction: null, sequence: null, pattern: null, figure: null, figureShows: null, relation: null };
      if (format === "spot-the-error" && s.mistakes?.length) {
        const skill = [...s.skills].sort((p, q) => (s.numbers?.[q]?.max ?? 0) - (s.numbers?.[p]?.max ?? 0))[0];
        const top = Math.min(99, s.numbers?.[skill]?.max ?? 99);
        const sums = Array.from({ length: Math.min(top, 30) }, (_, x) => Array.from({ length: Math.min(top, 12) }, (_, y) => [x + 2, y + 2] as const)).flat()
          .filter(([x, y]) => x >= y && x + y + 1 <= top);
        const [a, b] = sums[seed % sums.length];
        return {
          ...base, skill, text: `${a} + ${b} = ?`, operation: op("add", a, b),
          wrongAnswers: [{ value: num(a + b + 1), cause: "counted-one-extra", description: "Counts one too many", step: null }],
          easier: { text: "1 + 1 = ?", operation: op("add", 1, 1) }, shownWrong: 0,
        };
      }
      const max = Math.min(99, s.numbers?.[s.skills[0]]?.max ?? 99);
      const who = `${s.planned?.name ?? NAMES[seed % NAMES.length]} ${word(seed)}`;
      const reason = format === "written-reason";
      if (reason) return { ...base, text: `How do you know, ${who}?`, operation: null, wrongAnswers: [], easier: null, shownWrong: null };
      const plan = s.planned;
      if (plan?.say && plan.operation && (format === "write-number" || format === "show-work")) {
        const [x, y] = plan.operation.operands;
        const right = plan.operation.kind === "add" ? x + y : plan.operation.kind === "subtract" ? x - y : y - x;
        return {
          ...base, skill: s.aim?.skill ?? base.skill, text: plan.say, operation: { ...op("add", x, y), kind: plan.operation.kind },
          figure: plan.figure ?? null, figureShows: plan.figureShows ?? null,
          wrongAnswers: [{ value: num(x === right ? y : x), cause: "careless", description: "Writes a number from the question", step: null }],
          easier: null, shownWrong: null,
        };
      }
      if (plan?.say && s.aim?.kind === "sequence") {
        const start = 1 + (seed % 4);
        return { ...base, skill: s.aim.skill, format: "sequence", text: plan.say, sequence: { start: num(start), step: num(1), terms: 5, blanks: [1, 3] }, operation: null, wrongAnswers: [], easier: null, shownWrong: null };
      }
      const planned = plan?.numbers && plan.numbers[0] >= 1 && plan.numbers[0] + plan.numbers[1] + 1 <= max ? plan.numbers : null;
      const span = Math.max(1, max > 40 ? 19 : Math.min(9, max - 3));
      const twoWays = !planned && format === "two-ways" && max >= 64;
      let b = planned?.[1] ?? (twoWays ? [12, 13, 15, 16, 17, 18, 19, 22, 25][Math.floor(seed / 7) % 9] : 1 + ((seed + k) % span));
      const a = planned?.[0] ?? (twoWays ? [21, 23, 24, 26, 27, 28, 32, 34, 36, 37][(seed + k) % 10] : 1 + ((Math.floor(seed / 9) + 7 * k) % Math.max(1, max - span - 1)));
      for (let n = 0; n < span && sums.has(`${a},${b}`) && a + b + 2 <= max; n++) b = b % span + 1;
      sums.add(`${a},${b}`);
      const call = r.name === "workbook_page_redo" ? 1 : r.name === "workbook_page_shorter" ? 2 : 0;
      const stories = [`${who} picks ${a}. Then ${b} more. How many now?`, `${who} counts ${a}, then ${b} more. How many is that?`,
        `${who} stacks ${a}. Then ${b} more go on top. How many now?`, `${who} collects ${a} and then ${b} more. How many now?`];
      const story = stories[(k + (asked.page ?? 0) + call) % stories.length];
      if (s.aim?.kind === "missing-part" && b >= 2 && a + b <= 20 && format === "write-number") {
        return {
          ...base, text: `${a} + ? = ${a + b}`, operation: { ...op("add", a, a + b), kind: "missing-addend" },
          wrongAnswers: [{ value: num(a + b), cause: "careless", description: "Writes the total.", step: null }],
          easier: b >= 2 ? { text: `${a} + ? = ${a + b - 1}`, operation: { ...op("add", a, a + b - 1), kind: "missing-addend" } } : null, shownWrong: null,
        };
      }
      const bare = s.aim?.kind === "fact" || story.length > (s.room?.characters ?? Infinity);
      const form = (call + Math.floor(k / span)) % 3;
      return {
        ...base, text: bare ? [`${a} + ${b} = ?`, `? = ${a} + ${b}`, `${a} + ${b} =`][form] : story, operation: op("add", a, b),
        wrongAnswers: [{ value: num(a + b + 1), cause: "careless", description: "Counts 1 too many.", step: null }],
        easier: { text: "Try a smaller sum.", operation: op("add", 0, Math.min(a, b)) }, shownWrong: null,
      };
    }),
  };
}

export function workbookFakeAi(env: Record<string, string | undefined> = process.env): AiClient | null {
  const mode = env.WORKBOOK_AI_FAKE;
  if (env.NODE_ENV === "production" || (mode !== "on" && mode !== "slow")) return null;
  return fakeAiClient({
    model: "fake",
    answer: async (r) => {
      if (mode === "slow") await new Promise((done) => setTimeout(done, 1500));
      return fakeWorkbookItems(r);
    },
  });
}

const fromKey = (request: SolveRequest, wrong: boolean) => ({
  answers: request.key.map((k, i) => {
    const n = Number(k.right[0]);
    return { question: k.question, box: k.box, answer: wrong && i === 0 && Number.isFinite(n) ? String(n + 1) : k.right[0] };
  }),
  problem: null,
});

export function workbookFakeSolver(env: Record<string, string | undefined> = process.env): Solver | null {
  if (!workbookFakeAi(env)) return null;
  const hash = (t: string) => [...t].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  return {
    model: "fake",
    solve: async (request) => fromKey(request, hash(request.questions.map((q) => q.text).join("|")) % 12 === 0),
  };
}
