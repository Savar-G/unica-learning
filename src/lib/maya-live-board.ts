import type { Command } from "@/lib/board";
import type { Session, streamedDrawing } from "@/lib/maya";
import { noteKey } from "@/lib/maya/board-ties";
import { readNumbers } from "@/lib/maya/numbers";
import { stepFacts, tutorKind } from "@/lib/maya/tutor";
import type { OperationPackage } from "@/lib/question-package";

type Drawing = NonNullable<ReturnType<typeof streamedDrawing>>;

const NOT_SAID_AS_DONE = /\?\s*$|\b(?:if|not|never|don't|didn't|isn't|what|which|how|should|could|would|instead)\b/i;
const WRITES = /\b(?:write|writes|writing|put|puts|goes|leaves)\b/i;
const TRADES = /\b(?:carry|carries|carrying|trade|trades|trading|regroup|borrow|take (?:one|1|a) ten)\b/i;
const PLACES = ["hundred thousands", "ten thousands", "thousands", "hundreds", "tens", "ones"];
const EQUATION = /\d+(?: [+−×÷] \d+)+ = \d+/g;

export const numbersIn = (text: string): number[] => readNumbers(text, { fractions: true, operands: true }).values.flatMap((v) => (typeof v === "number" ? [v] : (v as { type?: unknown; value?: unknown }).type === "number" ? [(v as { value: number }).value] : []));

function inOrder(wanted: readonly number[], said: readonly number[]): boolean {
  let at = 0;
  for (const n of said) if (n === wanted[at]) at++;
  return at === wanted.length;
}

function placeIn(text: string): string | null {
  return PLACES.find((p) => new RegExp(`\\bin(?:to)? the ${p}\\b`, "i").test(text) || new RegExp(`\\bthe ${p.slice(0, -1)}s?(?:'s)? (?:place|column)\\b`, "i").test(text)) ?? null;
}

export function spokenDrawing(session: Session, sentence: string, index: number, prior: readonly Drawing["tied"][], lastPlace: string | null): { drawing: Drawing | null; place: string | null } {
  const pkg = session.package as OperationPackage;
  const named = placeIn(sentence);
  const nothing = { drawing: null, place: named ?? lastPlace };
  if (!session.tutor || session.noBoard || session.outcome || NOT_SAID_AS_DONE.test(sentence.replace(/[’]/g, "'"))) return nothing;
  const kind = tutorKind(pkg);
  const offers = new Set(kind.drawings(pkg).map((d) => d.id));
  const steps = stepFacts(pkg);
  const said = numbersIn(sentence);
  const worked = steps.flatMap((s) => (s.work.match(EQUATION) ?? []).filter((e) => inOrder((e.match(/\d+/g) ?? []).map(Number), said)).map((equation) => ({ equation, place: s.place ?? null })));
  const place = worked[0]?.place ?? named ?? lastPlace;
  const requests: { offer: string; place?: string }[] = [];
  if (offers.has("note")) for (const { equation } of worked) requests.push({ offer: "note", place: equation });
  const wrote = WRITES.exec(sentence);
  const digit = steps.find((s) => s.place && s.place === place);
  if (offers.has("digit") && wrote && digit && numbersIn(sentence.slice(wrote.index)).includes(Number(digit.result))) requests.push({ offer: "digit", place: digit.place });
  if (offers.has("trade") && TRADES.test(sentence)) requests.push({ offer: "trade" });
  if (!requests.length) return { drawing: null, place };
  const batch = session.batches + 1;
  const drawn = [...session.tutor.drawn];
  const commands: Drawing["tied"]["commands"] = [];
  const keys: string[] = [];
  for (const request of [...requests, ...requests]) {
    const made = kind.draw(pkg, [request], drawn, (i) => `tutor-note-${batch}-${commands.length + i}`);
    const fresh = [...made.keys, ...made.commands.flatMap((c) => (c.op === "write" && typeof c.text === "string" ? [noteKey(c.text)] : []))].filter((k) => !drawn.includes(k));
    if (!fresh.length) continue;
    commands.push(...made.commands);
    keys.push(...fresh);
    drawn.push(...fresh);
  }
  if (!commands.length) return { drawing: null, place };
  const after = prior.map((_, i) => i);
  const first = session.batches - prior.length + 1;
  return {
    place,
    drawing: {
      tied: { sentence: index, commands, keys, after }, keys,
      batch: { transactionId: `${session.callId}-b${batch}`, commands: commands as unknown as Command[], ...(after.length ? { after: after.map((k) => `${session.callId}-b${first + k}`) } : {}) },
    },
  };
}
