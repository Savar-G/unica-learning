import { type SlotName, type Block, type CoverContent, type PageContent, type PlannedSlot, type Omission } from "./workbook-page-content";
export {
  SLOTS, type SlotName, type Figure, type WorkedLine, type Intro, type Block, type DayContent,
  type CoverContent, type PlanRow, type HowPlanContent, type BackCoverContent, type BlankContent,
  type PageContent, type PlannedSlot, type Omission,
} from "./workbook-page-content";
import type { QuestionPackage } from "@/lib/question-package";
import type { PartKind, PlannedPage, PlannedPart, WorkbookPlan } from "@/lib/workbook-plan-data";
import type { DraftPage, WorkbookDraft } from "@/lib/workbook-render";
import { slotMax } from "@/lib/workbook-template";

function partSlots(part: PlannedPart, page: PlannedPage, level: number): { slots: { slot: SlotName; items: number }[]; why: string } {
  const k: PartKind = part.kind;
  const early = level <= 9;
  const has = (kind: PartKind) => page.parts.some((p) => p.kind === kind);
  const reviewPage = page.parts[0]?.kind === "remember-these" || page.parts[0]?.kind === "warm-up";
  const unitBPage = page.parts.some((p) => p.kind === "practice" && p.unit === "B");
  const laid = (slots: { slot: SlotName; items: number }[], why = "") => ({ slots, why });
  switch (k) {
    case "new-idea":
      if (part.unit === "B" && unitBPage) return laid([{ slot: "worked-example", items: 0 }], "a new Unit B step shows only its worked example on the Unit B page");
      if (has("try-first") && has("spot-the-error")) return laid([{ slot: "worked-example", items: 0 }], "no room for a Now you card beside Try this first and Spot the error");
      if (early && has("spot-the-error")) return laid([{ slot: "worked-example", items: 0 }], "no room for a Now you card beside Spot the error at U1 to U9");
      return laid(
        [{ slot: "worked-example", items: 0 }, { slot: "now-you", items: Math.min(part.items, has("spot-the-error") || early ? 2 : 4) }],
        has("spot-the-error") ? "the Now you card takes 2 items beside Spot the error" : early ? "the Now you card takes 2 items at U1 to U9" : "the Now you card takes at most 4 items",
      );
    case "practice": {
      if (page.type === "practice-2") {
        const room = early ? 4 : Math.max(0, 12 - (has("solve-it-two-ways") ? 4 : 0) - (has("spot-the-error") ? 4 : 0) - (has("remember-these") ? 4 : 0));
        const items = Math.min(part.items, room);
        const rows = Math.ceil(items / 4);
        return laid(Array.from({ length: rows }, (_, i) => ({ slot: "practice-row" as const, items: Math.min(4, items - i * 4) })), `Practice 2 has room for ${room} items beside its other blocks`);
      }
      if (part.unit === "B") {
        const reminder = page.parts.some((p) => p.kind === "new-idea" && p.unit === "B") ? [] : [{ slot: "reminder" as const, items: 0 }];
        const room = early && reminder.length === 0 && has("spot-the-error") ? 0 : 8 - (reminder.length === 0 ? 2 : 0) - (has("spot-the-error") ? 2 : 0) - (early || level >= 19 ? 2 : 0);
        return laid([...reminder, ...(room > 0 ? [{ slot: "unit-b-practice" as const, items: Math.min(part.items, room) }] : [])], `the Unit B page has room for ${room} practice items`);
      }
      const watch = part.faded?.watch ?? 0;
      const finish = part.faded?.finish ?? 0;
      const own = Math.max(0, part.items - watch - finish);
      const full = has("solve-it-two-ways") && has("spot-the-error");
      return laid([
        ...(watch > 0 ? [{ slot: "watch-one" as const, items: 0 }] : []),
        ...(finish > 0 ? [{ slot: "finish-these" as const, items: finish }] : []),
        { slot: "on-your-own", items: full ? Math.min(own, 2) : early ? Math.min(own, 3) : own },
      ], full ? "On your own takes 2 items beside Solve it two ways and Spot the error" : "On your own takes 3 items at U1 to U9");
    }
    case "word-problems":
      return level >= 4
        ? laid([{ slot: "word-problems", items: Math.min(part.items, has("remember-these") || early ? 2 : 3) }], "the stories page holds 2 stories beside a Remember these? block or at U4 to U9, else 3")
        : laid([{ slot: "word-problems", items: Math.min(part.items, has("remember-these") || early ? 2 : 3) }, { slot: "how-do-you-know", items: 1 }], "the stories page holds 2 stories beside a Remember these? block or at U1 to U9");
    case "picture-stories":
      return laid([{ slot: "picture-stories", items: Math.min(part.items, has("remember-these") && early ? 2 : part.items) }], "2 picture stories fit beside Remember these? at U1 to U9");
    case "math-in-the-world": return laid([{ slot: "math-in-the-world", items: 3 }]);
    case "remember-these":
      if (page.parts.some((p) => p.kind === "practice" && p.faded) && has("solve-it-two-ways") && has("spot-the-error")) return laid([], "the 6-page Practice page has no room for a spare Remember these? block");
      return laid([{ slot: "remember-these", items: early && !reviewPage ? Math.min(part.items, 2) : has("challenge") ? Math.min(part.items, 2) : part.items }], "a spare Remember these? block takes 2 items at U1 to U9");
    case "mixed-set": return laid([{ slot: "mixed-set", items: Math.min(part.items, 2) }], "the Mixed set takes 2 items beside the Challenge cards");
    case "warm-up": return laid([{ slot: "warm-up", items: Math.min(part.items, has("in-your-head") ? 27 : 30) }], "the warm-up takes 27 facts beside In your head");
    case "try-first": case "spot-the-error": case "solve-it-two-ways": case "in-your-head":
      return laid([{ slot: k, items: 1 }]);
    default: return laid([{ slot: k, items: part.items }]);
  }
}

const PANELS: Partial<Record<SlotName, number>> = { "worked-example": 4, "watch-one": 2, reminder: 2 };
const PARENT_CARDS = 6;
const PARENT_SPARE = 100;

const TRIMMABLE = new Set<SlotName>([
  "remember-these", "warm-up", "on-your-own", "practice-row", "unit-b-practice", "now-you", "word-problems", "mixed-set",
  "picture-stories", "friday-5", "unit-check", "mini-test", "already-know-it", "show-what-you-know", "level-test",
]);

function rowOf(x: PlannedSlot, level: number): number {
  if (level <= 3) return 2;
  const mid = level >= 10;
  switch (x.slot) {
    case "warm-up": return mid ? 3 : 2;
    case "practice-row": return 4;
    case "on-your-own": return mid ? 4 : 2;
    case "remember-these": case "unit-b-practice": case "picture-stories": return 2;
    case "friday-5": case "unit-check": case "mini-test": case "already-know-it": case "show-what-you-know": case "level-test":
      return x.items > 5 ? 2 : 1;
    default: return 1;
  }
}

export const dayLabel = (day: number, page: number, pages: number) => `Day ${day} · Page ${page} of ${pages}`;

export interface DayHeader {
  topic: string;
  title: string;
  subtitle: string;
  grownUp: string | null;
}

function rowHeight(x: PlannedSlot, level: number): number {
  if (level <= 3) return 130;
  const big = level <= 9;
  switch (x.slot) {
    case "practice-row": case "on-your-own": return big ? 60 : 100;
    case "mixed-set": return 110;
    case "word-problems": case "picture-stories": return big ? 130 : 150;
    case "warm-up": return big ? 60 : 50;
    case "show-what-you-know": case "level-test": return big ? 126 : 118;
    default: return big ? 54 : 46;
  }
}

export function headerGrowth(h: DayHeader, level: number, day: number, page: number, pages: number): number {
  const big = level <= 9;
  const lines = (text: string, perLine: number) => {
    let n = 1;
    let used = 0;
    for (const word of text.split(/\s+/)) {
      if (used > 0 && used + 1 + word.length > perLine) {
        n++;
        used = word.length;
      } else used += (used > 0 ? 1 : 0) + word.length;
    }
    return n;
  };
  const label = lines(dayLabel(day, page, pages), big ? 60 : 82) - 1;
  const title = lines(h.title, big ? 42 : 54) - 1;
  const subtitle = lines(h.subtitle, big ? 68 : 90) - 1;
  return label * (big ? 22 : 16) + title * (big ? 45 : 38) + subtitle * (big ? 28 : 21);
}

export interface PageLayout {
  slots: PlannedSlot[];
  omissions: Omission[];
}

const asked = (part: PlannedPart) => part.items - (part.kind === "practice" ? part.faded?.watch ?? 0 : 0);

export function pageSlots(page: PlannedPage, level: number, o: { headerGrowth?: number } = {}): PageLayout {
  const pages = level >= 19 ? 6 : 8;
  const why = new Map<number, string>();
  let slots: PlannedSlot[] = page.parts.flatMap((part, i) => {
    const laid = partSlots(part, page, level);
    if (laid.why) why.set(i, laid.why);
    return laid.slots.map((x) => {
      const max = x.slot in PANELS ? 0 : slotMax(x.slot, { level, pages });
      if (x.items > max && !(x.slot in PANELS)) why.set(i, `the ${x.slot} slot takes at most ${max} items`);
      return { ...x, items: Math.min(x.items, max), part: i };
    });
  }).filter((x) => x.items > 0 || x.slot in PANELS);

  if (level <= 3) {
    let room = PARENT_CARDS;
    const placed = new Map<PlannedSlot, number>();
    const order = [...slots.filter((x) => x.slot === "fix-it"), ...slots.filter((x) => x.slot !== "fix-it")];
    for (const x of order) {
      const at = slots.indexOf(x);
      const labelled = x.slot === "finish-these" || (x.slot === "on-your-own" && slots[at - 1]?.slot === "finish-these");
      const chip = at > 0 && !labelled ? 1 : 0;
      const cost = PANELS[x.slot];
      if (cost !== undefined) {
        if (room >= cost + 1) {
          room -= cost;
          placed.set(x, 0);
        }
        continue;
      }
      const items = Math.max(0, Math.min(x.items, room - chip));
      if (items > 0) {
        room -= items + chip;
        placed.set(x, items);
      }
      if (items < x.items) why.set(x.part, `a parent-led page holds ${PARENT_CARDS} cards`);
    }
    slots = slots.filter((x) => placed.has(x)).map((x) => ({ ...x, items: placed.get(x)! }));
  }

  slots = slots.map((x) => ({ ...x }));
  const grow = Math.max(0, (o.headerGrowth ?? 0) - (level <= 3 ? PARENT_SPARE : 0));
  const wrapped = `the page's header wraps, taking ${Math.ceil(grow)} px`;
  for (let freed = 0; freed < grow;) {
    const lists = slots.filter((x) => TRIMMABLE.has(x.slot) && x.items > 0);
    const candidates = lists.filter((x) => x.items > rowOf(x, level));
    const pool = candidates.length > 0 ? candidates : lists;
    const x = pool.find((c) => c.slot === "remember-these") ?? pool.at(-1);
    if (!x) break;
    x.items = Math.max(0, x.items - rowOf(x, level));
    freed += rowHeight(x, level);
    why.set(x.part, why.has(x.part) ? `${why.get(x.part)}; ${wrapped}` : wrapped);
  }
  slots = slots.filter((x) => x.items > 0 || x.slot in PANELS);

  const omissions = page.parts.flatMap((part, i): Omission[] => {
    const placed = slots.filter((x) => x.part === i).reduce((n, x) => n + x.items, 0);
    const extra = slots.filter((x) => x.part === i && x.slot === "how-do-you-know").reduce((n, x) => n + x.items, 0);
    const placedOwn = placed - extra;
    return placedOwn < asked(part)
      ? [{ part: i, kind: part.kind, requested: asked(part), placed: placedOwn, reason: why.get(i) ?? "the page has no room for it" }]
      : [];
  });
  return { slots, omissions };
}

export interface FilledBlock extends Omit<Block, "items"> {
  items: QuestionPackage[];
}

export interface FilledDayPage {
  blocks: FilledBlock[];
}

export interface BookInput {
  workbookId: string;
  childId: string;
  child: string;
  number: number;
  levelTitle: string;
  profileBuild: string | null;
  plan: WorkbookPlan;
  cover: Pick<CoverContent, "title" | "sentence" | "bullets" | "parentLine">;
  header(day: number, page: PlannedPage): DayHeader;
  fill(day: number, page: PlannedPage, slots: PlannedSlot[]): FilledDayPage;
  planRow(day: number): { topic: string; second: string };
  qrToken(n: number): string;
}

export interface BookOmission extends Omission {
  page: number;
  day: number;
  dayPage: number;
}

export interface AssembledBook {
  draft: WorkbookDraft;
  omissions: BookOmission[];
}

export const BOOK_PAGES_MAX = 84;

const two = (n: number) => String(n).padStart(2, "0");
export const pageId = (child: string, workbook: number, rest: string) => `UL·${child.toUpperCase()}·W${two(workbook)}·${rest}`;

export function assembleBook(o: BookInput): AssembledBook {
  const { plan } = o;
  const level = plan.level;
  const pages: DraftPage[] = [];
  const add = (type: string, dayLabel: string | null, content: PageContent, questions: DraftPage["questions"] = []) =>
    pages.push({ number: pages.length + 1, dayLabel, type, qrToken: o.qrToken(pages.length + 1), questions, content });
  const id = (rest: string) => pageId(o.child, o.number, rest);
  const pagesADay = Math.max(...plan.days.map((d) => d.pages.length));

  let next = 3;
  const ranges = plan.days.map((d) => {
    const range: [number, number] = [next, next + d.pages.length - 1];
    next += d.pages.length;
    return range;
  });

  add("cover", null, {
    kind: "cover", id: id("COVER"), level, child: o.child, workbook: o.number, levelTitle: o.levelTitle,
    madeFrom: o.number === 1 ? "assessment" : "last-workbook", pagesADay, minutes: { ...plan.timeTarget }, ...o.cover,
  });
  add("how-plan", null, {
    kind: "how-plan", id: id("HOW+PLAN"), level, child: o.child, workbook: o.number, pagesADay, minutes: { ...plan.timeTarget },
    rows: plan.days.map((d, i) => ({ day: d.day, ...o.planRow(d.day), pages: ranges[i] })),
  });
  const omissions: BookOmission[] = [];
  for (const d of plan.days) {
    for (const planned of d.pages) {
      const n = pages.length + 1;
      const header = o.header(d.day, planned);
      const layout = pageSlots(planned, level, { headerGrowth: headerGrowth(header, level, d.day, planned.number, d.pages.length) });
      omissions.push(...layout.omissions.map((x) => ({ ...x, page: n, day: d.day, dayPage: planned.number })));
      const filled = o.fill(d.day, planned, layout.slots);
      const questions: DraftPage["questions"] = [];
      const blocks: Block[] = filled.blocks.map((b) => ({
        ...b,
        items: b.items.map((p) => {
          const number = questions.length + 1;
          questions.push({ number, package: { ...p, ref: { source: "workbook", workbookId: o.workbookId, page: n, question: number } } });
          return number;
        }),
      }));
      add(planned.type, `Day ${d.day}`, {
        kind: "day", id: id(`D${two(d.day)}·P${planned.number}`), level, day: d.day, page: planned.number, pages: d.pages.length,
        ...header, blocks,
      }, questions);
    }
  }

  while (pages.length % 4 !== 0) add("blank", null, { kind: "blank", id: id(`BLANK·P${pages.length + 1}`), level });
  if (pages.length > BOOK_PAGES_MAX) throw new Error(`the book has ${pages.length} pages; at most ${BOOK_PAGES_MAX} can be stitched`);
  return { draft: { id: o.workbookId, childId: o.childId, number: o.number, levels: [level], profileBuild: o.profileBuild, pages }, omissions };
}
