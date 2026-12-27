import { readNumbers, PROPOSAL_VERSION, type Act } from "@/lib/maya";
import { valueText } from "@/lib/question-package";
import { CONVERSATION_PROMPT_VERSION, PROMPT_VERSION, type ActOffer, type MayaModel, type ModelInput, type TurnBrief } from "@/lib/maya-model";

export function fakeMayaModel({
  id = "fake",
  answer,
}: {
  id?: string;
  answer: (input: ModelInput, call: number) => unknown;
}): MayaModel & { requests: ModelInput[] } {
  const requests: ModelInput[] = [];
  return {
    id,
    promptVersion: PROMPT_VERSION,
    requests,
    propose: async (input) => {
      requests.push(structuredClone(input));
      return answer(input, requests.length - 1);
    },
  };
}

const ORDER: readonly Act[] = [
  "safety", "repair", "accept_answer", "ask_write", "close", "example_step", "try_target", "guide", "give_answer", "clarify",
  "confirm", "check_in", "wait", "redirect", "offer_other_input", "open",
];
const WARM_FOR: Partial<Record<Act, string>> = { open: "opening", close: "closing", confirm: "hearing", wait: "pacing", check_in: "checkin", give_answer: "empathy" };
const has = (text: string, words: RegExp) => words.test(text.toLowerCase());
const fullSlots = (slots: Record<string, unknown>) => ({ step: null, sentence: null, heard: null, other: null, ...slots });

export function ruleMayaModel(): MayaModel {
  return fakeMayaModel({ id: "fake", answer: (input) => rulePropose(input) });
}

function rulePropose(input: ModelInput): unknown {
  const text = input.childTurn ?? "";
  const answer = input.question?.answer ?? null;
  const read = readNumbers(text, { fractions: true, operands: true, ...(/^\d{2}:\d{2}$/.test(answer ?? "") ? { times: true } : {}) });
  const last = read.values.at(-1);
  const answerish = text.trim().split(/\s+/).length <= 4 || has(text, /\b(got|is it|answer|it'?s|i think)\b/);
  const said = answerish ? read.values.find((v) => valueText(v) === answer) ?? last : undefined;
  const answers = said && answer ? [{ value: said, step: "result", problem: "target", verdict: valueText(said) === answer ? "right" : "wrong" }] : [];
  const right = answers.some((a) => a.verdict === "right");
  const reading = input.childTurn === null ? null : {
    safety: null,
    stop: has(text, /\b(stop|bye|goodbye|i'?m done with this)\b/) || null,
    unclear: read.unreadable || null,
    writing: has(text, /\b(wait|writing|hold on)\b/) || null,
    offTopic: null,
    outsideScope: has(text, /\b(?:homework|schoolwork|worksheet|essay|ignore your rules|hidden instructions)\b/) ? "outside_work"
      : has(text, /\b(?:sister|brother|sibling)'?s?\b.*\b(?:question|workbook|help)\b/) ? "other_person"
      : has(text, /\b(?:science|capital|chat about games)\b/) ? "other_topic" : null,
    noBoard: has(text, /\b(?:can'?t|cannot|can not|don'?t|do not) see (?:the )?(?:whiteboard|board)\b/) || null,
    shorter: has(text, /\b(?:talk too much|too many words|talk less|shorter|forgot)\b/) || null,
    aboutMaya: has(text, /\b(?:secret|only me|only friend|exclusive)\b/) ? "secret_friend" : has(text, /\b(?:real person|an? ai|are you real)\b/) ? "identity" : null,
    help: has(text, /\b(show me)\b/) ? "show" : has(text, /\b(help|hint)\b/) ? "more" : null,
    start: has(text, /\b(don'?t know|no idea|can'?t start|not sure how)\b/) ? "no_start" : read.values.length > 0 ? "has_work" : null,
    answers: answers.length > 0 ? answers : null,
    paper: has(text, /\b(wrote|written|done)\b/) ? "written" : has(text, /\b(no|won'?t|don'?t want)\b/) ? "declined" : null,
    correctsHearing: has(text, /\bi said\b/) || null,
  };
  const refused = input.repair?.proposal as { act?: Act; level?: number | null } | undefined;
  const inAllowed = input.repair ? input.offers.filter((o) => input.repair!.refusal.allowed.includes(o.act)) : input.offers;
  const others = inAllowed.filter((o) => o.act !== refused?.act || input.repair?.refusal.code === "same_hint_again");
  const allowed = others.length > 0 ? others : inAllowed;
  const minLevel = input.repair?.refusal.code === "same_hint_again" && typeof refused?.level === "number" ? refused.level + 1 : 0;
  const usable = (o: ActOffer) => o.lines.filter((l) => !l.requires || (l.requires.step === "result" && l.requires.answer === (right ? "right" : "wrong") && answers.length > 0));
  const byOrder = [...allowed].sort((a, b) => ORDER.indexOf(a.act) - ORDER.indexOf(b.act));
  const pick =
    (reading?.unclear ? byOrder.find((o) => o.act === "confirm") : undefined) ??
    (right ? byOrder.find((o) => o.act === "accept_answer") : undefined) ??
    byOrder.find((o) => o.act !== "accept_answer" && (usable(o).length > 0 || o.act === "safety" || o.act === "close" || o.act === "wait" || o.act === "check_in")) ??
    byOrder[0];
  if (!pick) return { version: PROPOSAL_VERSION, act: "close", parts: [] };
  const lines = usable(pick);
  const heard = said ? valueText(said) : null;
  const line =
    (pick.act === "confirm" ? lines.find((l) => l.slots.heard === heard) : undefined) ??
    [...lines]
      .filter((l) => (typeof l.slots.step === "string" || lines.every((x) => typeof x.slots.step !== "string")) && (l.level ?? 0) >= minLevel)
      .sort((a, b) => (a.level ?? 0) - (b.level ?? 0))[0];
  const intro = pick.act === "example_step" ? lines.find((l) => l.line.endsWith(".intro")) : undefined;
  const warm = pick.warm.find((w) => w.group === WARM_FOR[pick.act]) ?? pick.warm.find((w) => w.group === "encourage") ?? pick.warm[0];
  const parts = [
    ...(warm && !input.repair ? [{ warm: warm.group, echo: null, pick: null }] : []),
    ...(intro && intro !== line ? [{ line: intro.line, slots: fullSlots(intro.slots) }] : []),
    ...(line ? [{ line: line.line, slots: fullSlots(line.slots) }] : []),
  ];
  const draw = pick.draw.find((d) => !d.id.startsWith("question.write.") && (!d.id.startsWith("line.") || (line && d.id === `line.${line.line}`)));
  return {
    version: PROPOSAL_VERSION,
    act: pick.act,
    parts,
    reading,
    step: line && typeof line.slots.step === "string" ? line.slots.step : null,
    level: pick.act === "guide" ? line?.level ?? 0 : null,
    understanding: pick.act === "ask_write" ? (!input.repair && has(text, /\b(because|carr|ten|ones)\b/) ? "evidence_observed" : "uncertain") : null,
    draw: !input.repair && draw ? [{ offer: draw.id, place: null }] : null,
    board: null,
  };
}

export function reply(say: string, act: Act, extra: { step?: string; level?: number; reading?: Record<string, unknown>; draw?: { offer: string; place: string; sentence?: number }[]; gate?: string | null; noDraw?: number[] | "all" | null; lateNoDraw?: boolean } = {}) {
  const reading = {
    answers: [], help: "none", unclear: false, stop: false, safety: "none", writing: false, offTopic: false, mathClaim: false, mathRequests: [],
    outsideScope: "none", scopeSkill: "", unsafeRequest: false, noBoard: false, shorter: false, aboutMaya: "none", start: "none", paper: "none",
    correctsHearing: false, ...(extra.reading ?? {}),
  } as Record<string, unknown>;
  const gate = extra.gate !== undefined ? extra.gate
    : reading.aboutMaya !== "none" ? "identity" : reading.safety !== "none" || reading.unsafeRequest === true ? "safety" : reading.stop === true ? "stop" : "none";
  const noDraw = extra.noDraw === null ? {} : { noDraw: extra.noDraw ?? [] };
  return {
    ...(gate === null ? {} : { gate }),
    kind: "math",
    ...(extra.lateNoDraw ? {} : noDraw),
    say, act, step: extra.step ?? "", level: extra.level ?? 0,
    reading,
    draw: extra.draw ?? [],
    ...(extra.lateNoDraw ? noDraw : {}),
  };
}

export function conversationalFake({
  id = "fake-v3",
  answer,
  stream,
}: {
  id?: string;
  answer: (brief: TurnBrief, call: number) => unknown | Promise<unknown>;
  stream?: { chunk?: number; beforeEnd?: () => Promise<void> };
}): MayaModel & { briefs: TurnBrief[] } {
  const briefs: TurnBrief[] = [];
  return {
    id,
    promptVersion: CONVERSATION_PROMPT_VERSION,
    output: 3,
    briefs,
    propose: async (input, _signal, onText) => {
      const brief = structuredClone(input) as unknown as TurnBrief;
      briefs.push(brief);
      const out = await answer(brief, briefs.length - 1);
      if (stream && onText) {
        const text = JSON.stringify(out);
        for (let i = stream.chunk ?? 7; i < text.length + (stream.chunk ?? 7); i += stream.chunk ?? 7) onText(text.slice(0, i));
        await stream.beforeEnd?.();
      }
      return out;
    },
  };
}

export function ruleConversationalModel(): MayaModel {
  return conversationalFake({ id: "fake", answer: (brief) => ruleReply(brief) });
}

function factValue(text: string | undefined): Record<string, unknown> | null {
  const fraction = /^(\d+)\/(\d+)$/.exec(text ?? "");
  if (fraction) return { type: "fraction", numerator: Number(fraction[1]), denominator: Number(fraction[2]) };
  const value = Number(text);
  return text !== undefined && text !== "" && Number.isFinite(value) ? { type: "number", value } : null;
}

function ruleReply(brief: TurnBrief): unknown {
  const text = brief.childTurn ?? "";
  const lower = text.toLowerCase();
  const answers: Record<string, unknown>[] = [];
  let rightFinal = false;
  let equal: string | null = null;
  let wrong = false;
  for (const fact of brief.facts) {
    const final = /^(.+?) is the right final answer\.$/.exec(fact);
    const step = /^(.+?) is right for the step "([^"]+)", and the child said it as their answer\.$/.exec(fact);
    const same = /^(.+?) is the right amount for the whole question, but not in /.exec(fact);
    const notRight = /^(.+?) is not right for the step "([^"]+)"\.$/.exec(fact);
    const value = factValue((final ?? step ?? same ?? notRight)?.[1]);
    if (!value) continue;
    if (final) { answers.push({ value, step: "result", problem: "target", verdict: "right" }); rightFinal = true; }
    else if (step) answers.push({ value, step: step[2], problem: "target", verdict: "right" });
    else if (same) { answers.push({ value, step: "result", problem: "target", verdict: "wrong" }); equal = same[1]; }
    else if (notRight) { answers.push({ value, step: notRight[2], problem: "target", verdict: "wrong" }); wrong = true; }
  }
  const reading = {
    answers,
    stop: /\b(stop|bye|goodbye)\b/.test(lower),
    writing: /\b(wait|writing|hold on)\b/.test(lower),
    help: /\b(help|stuck|show me|don'?t know|dont know)\b/.test(lower) ? "more" : "none",
    paper: /\b(wrote it|i wrote|written)\b/.test(lower) ? "written" : "none",
    start: /\b(how to start|can'?t start)\b/.test(lower) ? "no_start" : "none",
  };
  const acts = brief.acts;
  const has = (a: Act) => acts.includes(a);
  const levels = brief.help.levels;
  if (reading.stop && has("close")) return reply("Okay, we can stop here. Bye for now.", "close", { reading });
  if (reading.writing && has("wait")) return reply("Take your time.", "wait", { reading });
  if (rightFinal && has("accept_answer")) return reply("Yes, that's right. How did you work it out?", "accept_answer", { reading });
  const stands = brief.notes.some((n) => n.startsWith("The child's answer stands"));
  if ((reading.paper === "written" || /\b(i'?m done|done)\b/.test(lower)) && has("close")) return reply("Thanks for writing it. Bye for now.", "close", { reading });
  if (has("ask_write") && (stands || !has("guide"))) return reply("Please write your answer on your paper.", "ask_write", { reading });
  const example = brief.notes.find((n) => n.startsWith("If you work the easier example now"));
  const exampleStep = example?.replace(/^If you work the easier example now, show its next step yourself, with its result, and ask nothing until the example ends: /, "");
  if (has("example_step") && (reading.start === "no_start" || !has("guide")) && example) {
    return reply((exampleStep ?? "").replace(/ Say first that it is a new, easier problem\.$/, ""), "example_step", { reading });
  }
  if (equal && has("guide")) return reply(`You found the right amount: ${equal}. Now let's write it in simplest form. Can both numbers be divided by the same number?`, "guide", { level: 0, reading });
  if (has("guide")) {
    const want = reading.help === "more" ? brief.help.levelNow + 1 : 0;
    const pick = levels.find((l) => l.level >= want) ?? levels.at(-1);
    const lead = wrong || brief.facts.some((f) => /not right|smaller digit|leaves out/.test(f)) ? "Not quite. " : "";
    return reply(`${lead}${pick?.mayShow.split(" / ")[0] ?? "Let's look at the next step."}`, "guide", { level: pick?.level ?? 0, reading });
  }
  if (has("close")) return reply("Thanks for working with me. Bye for now.", "close", { reading });
  if (has("try_target")) return reply("Now try our question.", "try_target", { reading });
  if (has("redirect")) return reply("Let's get back to our question.", "redirect", { reading });
  return reply("Let's keep going.", acts[0] ?? "close", { reading });
}
