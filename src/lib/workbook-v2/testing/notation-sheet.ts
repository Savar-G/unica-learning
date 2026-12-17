// A synthetic sheet with every kind of notation, for the tests of the drawer and its checks. The page geometry of the
// higher levels is not drawn yet (UNI-249), so the slots here are plain rectangles inside the frame of the example page.
import { notationToken, wordToken, type Ink, type Notation, type PageModel, type Region, type Rect } from "../contract";
import { PRINTED_ROLES, type TypeRoleName } from "../type-roles";
import { goodPages } from "./sample";

const num = (text: string) => ({ kind: "num", text }) as const;
const v = (name: string) => ({ kind: "var", name }) as const;
const sign = (s: Extract<Notation, { kind: "sign" }>["sign"]): Notation => ({ kind: "sign", sign: s });
const row = (...items: Notation[]): Notation => ({ kind: "row", items });
const stacked = (n: Notation, d: Notation): Notation => ({ kind: "frac", form: "stacked", num: n, den: d });

/** One notation of each kind that the ticket names, each as a question of a higher level would print it. */
export const EVERY_NOTATION: Readonly<Record<string, Notation>> = {
  "stacked fraction": row(stacked(num("3"), num("4")), sign("+"), stacked(num("5"), num("8")), sign("=")),
  "inline fraction": row({ kind: "frac", form: "inline", num: num("7"), den: num("12") }, sign("−"), { kind: "frac", form: "inline", num: num("1"), den: num("3") }),
  "mixed number": row({ kind: "mixed", whole: num("2"), num: num("1"), den: num("3") }, sign("×"), { kind: "mixed", whole: num("1"), num: num("1"), den: num("2") }),
  exponent: row({ kind: "power", base: v("x"), exponent: num("2") }, sign("+"), { kind: "power", base: num("3"), exponent: row(v("n"), sign("+"), num("1")) }),
  "square root": row({ kind: "root", radicand: num("144"), index: null }, sign("+"), { kind: "root", radicand: stacked(num("9"), num("16")), index: null }),
  "cube root": { kind: "root", radicand: num("27"), index: num("3") },
  inequality: row(num("2"), v("x"), sign("−"), num("5"), sign("≤"), num("11"), sign("<"), v("y")),
  "absolute value": row({ kind: "abs", body: row(num("3"), sign("−"), num("8")) }, sign("≥"), { kind: "abs", body: v("x") }),
  "function notation": row({ kind: "apply", name: "f", args: [v("x")] }, sign("="), { kind: "power", base: v("x"), exponent: num("2") }, sign("−"), { kind: "apply", name: "sin", args: [v("θ")] }),
  limit: { kind: "limit", variable: v("x"), to: num("0"), body: stacked({ kind: "apply", name: "sin", args: [v("x")] }, v("x")) },
  integral: { kind: "integral", lower: num("0"), upper: num("1"), body: { kind: "power", base: v("x"), exponent: num("2") }, variable: v("x") },
  "indefinite integral": { kind: "integral", lower: null, upper: null, body: { kind: "group", body: row(num("2"), v("x"), sign("+"), num("1")) }, variable: v("x") },
};

/** Notation in a slot takes the role of a worked example's working: 18 points. */
export const NOTATION_ROLE: TypeRoleName = "example-maths";
/** The place of each slot: two columns of six on the example page, inside its frame (a front page: x from 112 to 582). */
const SLOT = { x: 114, y: 110, w: 220, h: 72, gap: 6, pitch: 78 } as const;
/** The word problem below the slots, with notation inside its text. */
export const STORY_RECT: Rect = { x: 114, y: 584, w: 440, h: 60 };
export const STORY_ROLE: TypeRoleName = PRINTED_ROLES.story;

const slotRect = (i: number): Rect => ({ x: SLOT.x + (i % 2) * (SLOT.w + 4 * SLOT.gap), y: SLOT.y + Math.floor(i / 2) * SLOT.pitch, w: SLOT.w, h: SLOT.h });

/** A slot that holds one notation, centred in its place, with room round it. */
export function notationSlot(page: PageModel, id: string, rect: Rect, notation: Notation, role = NOTATION_ROLE): Region {
  const ink: Ink = { kind: "math", rect: { x: rect.x + SLOT.gap, y: rect.y + SLOT.gap, w: rect.w - 2 * SLOT.gap, h: rect.h - 2 * SLOT.gap }, role, notation, align: "center" };
  return { id: `${page.id}/${id}`, role: "slot", rect, item: null, part: null, ink: [ink] };
}

/** A word problem slot whose text holds `tokens`, as a story question of a higher level would print it. */
export function storySlot(page: PageModel, id: string, rect: Rect, tokens: Extract<Ink, { kind: "flow" }>["tokens"], role = STORY_ROLE): Region {
  const ink: Ink = { kind: "flow", rect, role, tokens };
  return { id: `${page.id}/${id}`, role: "slot", rect, item: null, part: null, ink: [ink] };
}

const words = (text: string) => text.split(" ").map(wordToken);

/** The frame of the example front page: heading, instruction, footer, QR code and scan marks, and none of its questions. */
export function framePage(): PageModel {
  const [front] = goodPages();
  return { ...front, regions: front.regions.filter((r) => r.item === null && r.role !== "slot") };
}

/** The sheet: every notation in a slot of its own, and a word problem with notation in its line. */
export function notationSheet(): PageModel {
  const page = framePage();
  const slots = Object.values(EVERY_NOTATION).map((notation, i) => notationSlot(page, `slot-${i + 1}`, slotRect(i), notation));
  const story = storySlot(page, "slot-story", STORY_RECT, [
    ...words("Sam pours"), notationToken({ kind: "frac", form: "inline", num: num("3"), den: num("2") }),
    ...words("cups of juice into a jug that holds"), notationToken({ kind: "frac", form: "inline", num: num("7"), den: num("2") }),
    ...words("cups. How many cups are left to fill if"), notationToken(row({ kind: "power", base: num("2"), exponent: num("2") }, sign("−"), num("1"), sign("=") , num("3"))),
    ...words("more are poured?"),
  ]);
  return { ...page, regions: [...page.regions, ...slots, story] };
}

/** Each notation in its own large slot, with IDs that match the typesetter report. */
export function notationPages(notations: readonly Notation[], role?: TypeRoleName): PageModel[] {
    const frame = framePage();
    return notations.map((n, i) => ({ ...frame, id: `${frame.id}-${i}`, regions: [...frame.regions, notationSlot(frame, "slot-7", { x: 100, y: 150, w: 420, h: 300 }, n, role)] }));
  }
