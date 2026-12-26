import type { Assistance, Session } from "@/lib/maya/session";
import type { MayaTrace, TraceTurn } from "@/lib/maya-trace";
import type { QuestionPackage } from "@/lib/question-package";

export const requests = ["brief", "picture", "example", "try", "slow", "words"] as const;
export type Request = typeof requests[number];
export const intents = ["trade", "carry", "start", "check", "repeat", "why", "help"] as const;
export type Intent = typeof intents[number];
export const moves = ["picture", "example", "small", "explain"] as const;
export type Move = typeof moves[number];
export type Observation = {
  turn: number;
  step: string;
  intent: Intent | null;
  request: Request | null;
  borrow: boolean;
  check: "right" | "wrong" | "unknown";
  help: Assistance;
  move: Move | null;
  result: "progress" | "more" | "unknown" | "revealed";
};
export type Teaching = { revision: number; cue?: string; focus?: string; turns: Observation[] };
export type TeachingLog = { v: 1; revision: number; turns: Observation[] };
export const MAX_OBSERVATIONS = 32;

export function classifyRequest(raw: string, pkg: QuestionPackage, current: string) {
  const text = raw.toLowerCase().replaceAll("’", "'").slice(0, 500);
  const request: Request | null =
    /\b(no (?:more )?(?:pictures?|drawing|board)|don't (?:draw|show)|words only)\b/.test(text) ? "words" :
    /\b(let me (?:try|do)|on my own|no hints?)\b/.test(text) ? "try" :
    /\b(slow(?:er| down)|go slowly)\b/.test(text) ? "slow" :
    /\b(shorter|less talk|one step at a time|fewer words)\b/.test(text) ? "brief" :
    /\b(draw (?:it|that|me|a)|show (?:it|me|that) on|(?:a|with) (?:picture|drawing))\b/.test(text) ? "picture" :
    /\b(an|another|easier|a smaller) example\b/.test(text) ? "example" : null;
  const columns = pkg.steps.filter(s => s.kind === "subtract-column" || s.kind === "add-column");
  const place = columns.find(s => text.includes(s.place));
  const changed = columns.find(s => s.kind === "subtract-column" && s.lent && s.top > 0 &&
    new RegExp(`\\b(?:why|how).*\\b${s.top} (?:a |now |become |turn into )?${s.top - 1}\\b`).test(text));
  const change = changed ?? (/\b(?:ten|tens|lend|lent)\b/.test(text) ? columns.find(s => s.kind === "subtract-column" && s.lent && s.place === "tens") : null);
  const trade = columns.some(s => s.kind === "subtract-column" && s.regrouped);
  const carry = columns.some(s => s.kind === "add-column" && s.carryOut > 0);
  const borrow = trade && /\bborrow(?:ing|ed)?\b/.test(text);
  const asks = /\b(?:why|how|when|where|what|do i|can i|don't get|don't understand)\b|\?/.test(text);
  const intent: Intent | null =
    /\b(say (?:that|it) again|repeat|didn't hear|what did you say)\b/.test(text) ? "repeat" :
    /\b(is (?:this|it|that) (?:right|correct)|am i right|check (?:it|this|that|my))\b/.test(text) ? "check" :
    /\b(where (?:do|should) (?:we|i) (?:start|begin)|how (?:do|can|should) (?:we|i) (?:start|begin)|what.*first)\b/.test(text) ? "start" :
    trade && asks && (changed || borrow || /\b(trade|regroup|trading|ten go|tens (?:digit )?change|lend)\b/.test(text)) ? "trade" :
    carry && asks && /\b(carry|carried|extra one|write the one)\b/.test(text) ? "carry" :
    /\bwhy\b/.test(text) ? "why" :
    /\b(help|stuck|confused|don't (?:understand|know|get)|show me how)\b/.test(text) ? "help" : null;
  const step = (intent === "trade" && change ? change : place)?.id ?? current;
  return { intent, request, step, borrow };
}

export function observe(s: Session, answer: { step: string; verdict: string } | undefined, verdict?: string) {
  if (!s.teaching || !s.package || !s.turn || s.turn.uncertain || s.scopeDue || s.safety.flagged || s.replies?.length) return;
  const turn = s.turns.filter(t => t.speaker === "child").length;
  const signals = classifyRequest(s.turn.text, s.package, s.ladder.step);
  const check = answer?.verdict === "right" && verdict === "right" && !s.turn.text.includes("?") ? "right" : verdict === "wrong" ? "wrong" : "unknown";
  const step = answer?.step ?? signals.step;
  const help = s.assistance.includes("answer_given") ? "answer_given" :
    s.assistance.includes("guided") ? "guided" : s.assistance.includes("worked_example") ? "worked_example" :
    s.assistance.includes("hint") ? "hint" : "independent";
  const rows = s.teaching.turns;
  rows.push({ ...signals, turn, step, check, help, move: null, result: "unknown" });
  if (rows.length > MAX_OBSERVATIONS) rows.shift();
}

type DeliveryTrace = Pick<MayaTrace, "turns" | "board">;

function delivered(trace: DeliveryTrace, at: number, until: number, voice: boolean): Move | null {
  const span = trace.turns.slice(at + 1, until);
  const replies = span.filter((t): t is Extract<TraceTurn, { kind: "maya" }> => t.kind === "maya" && !!t.output);
  const out = replies[0]?.output;
  if (!out || replies.length !== 1 || span.some(t => t.kind === "partial" || (t.kind === "maya_said" && t.cancelled))) return null;
  if (out.board.length) {
    if (!out.board.every(id => trace.board.some(b => b.transactionId === id && b.fate === "shown"))) return null;
    if (out.act === "example_step") return "example";
    const picture = trace.board.some(b => out.board.includes(b.transactionId) && b.commands.some(command =>
      typeof command === "object" && command !== null && "op" in command &&
      ["regroup", "model", "place_chart", "fraction", "number_line", "jump", "arrow"].includes(String(command.op))));
    return out.act === "guide" && picture ? "picture" : null;
  }
  if (voice && (!out.say.length || !out.say.every(line => span.some(t => t.kind === "maya_said" && t.text === line && !t.cancelled)))) return null;
  if (out.act === "example_step") return "example";
  if (out.act !== "guide" && out.act !== "try_target") return null;
  const words = out.say.join(" ");
  return /\b(?:minus|plus|take away|add|subtract)\b.*\?/i.test(words) ? "small" :
    /\b(?:because|trade|borrow|regroup|carry)\b/i.test(words) ? "explain" : null;
}

export function teachingLog(s: Session, trace: DeliveryTrace, voice: boolean): TeachingLog | null {
  if (!s.teaching || !s.package || !s.outcome || s.safety.flagged || s.mishearing.corrections ||
    !["solved", "child_stopped", "maya_closed", "time_limit"].includes(s.outcome.reason)) return null;
  const children = trace.turns.flatMap((t, i) => t.kind === "child" ? [i] : []);
  const rows = s.teaching.turns;
  const turns = rows.map((row, i): Observation => {
    const next = rows[i + 1];
    if (!next || next.turn !== row.turn + 1 || children[next.turn - 1] === undefined) return row;
    const move = delivered(trace, children[row.turn - 1], children[next.turn - 1], voice);
    if (!move) return row;
    const owns = next.step === "result" ? s.solved === "child" :
      s.tutor ? s.tutor.childFirst?.includes(next.step) : s.done.includes(next.step) && next.help !== "guided";
    const result = s.outcome?.assistance === "answer_given" || next.help === "answer_given" ? "revealed" :
      next.check === "right" && owns && (next.step === row.step || next.step === "result") ? "progress" :
      next.step === row.step && (next.check === "wrong" || (next.intent && !["repeat", "check"].includes(next.intent))) ? "more" : "unknown";
    return { ...row, move, result };
  });
  return { v: 1, revision: s.teaching.revision, turns };
}

export const requestCue: Record<Request, string> = {
  brief: "Use one short sentence at a time.", slow: "Slow down and pause between steps.",
  try: "Let the child try first.", picture: "Offer a drawing if available.", words: "Use words only.",
  example: "Offer the checked easier example if allowed.",
};

export function teachingNotes(s: Session): string[] {
  if (!s.teaching || s.solved || s.safety.flagged || s.stopRequested || s.scopeDue || s.replies?.length || !s.turn || s.turn.uncertain) return [];
  const rows = s.teaching.turns;
  const current = rows.at(-1);
  const request = rows.findLast(t => t.request)?.request;
  const stuck = current?.intent && current.intent !== "repeat" && current.intent !== "check" &&
    rows.slice(-3, -1).some(t => t.step === current.step && (t.intent === current.intent || t.check === "wrong"));
  const cue = current?.request ? requestCue[current.request] :
    stuck ? "Try a different explanation for this step." : request ? requestCue[request] :
    (s.teaching.focus && s.done.includes(s.teaching.focus)) ||
    (current?.check === "right" && (!s.teaching.focus || current.step === s.teaching.focus || current.step === "result")) ? undefined : s.teaching.cue;
  if (!cue || (s.noBoard && cue.includes("drawing"))) return [];
  return [`Optional teaching cue. Follow today's work and requests first. Never mention history or assume an answer. ${cue}`];
}
