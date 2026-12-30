import { applyBatch, createScene, type Batch } from "@/lib/board";
import { clearStop, hideName, mathReviewInput, SAFETY_GUIDANCE, step, streamedDrawing, turnFacts, type Effect, type LiveEnd, type MathReviewResult, type Session, type SessionEvent, type Severity } from "@/lib/maya";
import { saysStuck } from "@/lib/maya/numbers";
import { asksSum, neutralTalk } from "@/lib/maya/neutral-talk";
import { childTurnFacts, childAnswerOf, liveHelp, withHelp, withoutSolved } from "@/lib/maya/session";
import { doneReply } from "@/lib/maya/teaching-reads";
import { isTutorQuestion, stepFacts } from "@/lib/maya/tutor";
import { unfamiliarMethod, withoutCause } from "@/lib/maya/unfamiliar-method";
import { aboutEarlier, bareAnswer, changesAnswer, changesNew, cleanAnswer, givesOther, goesBack, inQuestion, onTheWay, outsideHelp, toldHelp, ownTry, plainAnswer, sumText, trueStep, turnsBack } from "@/lib/maya-live-answer";
import { changesParts, childLines, givesHelp, heardTalk, helpedLate, lastAsked, knownValues, onlyWaits, readable, saidJustBefore, statesWhole, triedBeforeHelp } from "@/lib/maya-live-asked";
import { numbersIn, spokenDrawing } from "@/lib/maya-live-board";
import { asSaid, isUnsure, joinedLine, joinedTens, oneNumber, spelled, unsureNumbers } from "@/lib/maya-live-line";
import { earliest, endOf, hearing, keepMarks, mayStart, recoverMoments, swapsOf, talkBefore, type Said, type TalkMarks } from "@/lib/maya-live-talk";
import { sameSpot, spotId, type LiveCheck, type MathFix, type Spot } from "@/lib/maya-live-math";
import { openMistakes } from "@/lib/maya-live-mistakes";
import { holdNote, settledLine } from "@/lib/maya-live-settled";
import { stuckSteps } from "@/lib/maya-live-stuck";
import { standsAlone } from "@/lib/maya-live-sums";
import { MAX_LIVE_EVENTS, newLiveReport, withSwaps, type LiveEventKind, type LiveReport } from "@/lib/maya-live-report";
import { answerText, ASKS_HELP, askWhy, bothWays, CODE_LABEL, GUESSED, JUDGES, NEUTRAL_CUT, NOT_THE_STEP, ONE_MORE, PART_MORE, PLAIN, PRAISES, UNSURE_FACT, words } from "@/lib/maya-live-words";
import type { HeldLine, LiveHeard, LiveSaid, OwedWords } from "@/lib/maya-live-types";
import { createTextSession, type FinishOptions, type SavedTextSession, type TextOutput, type TextSession, type TextSessionOptions } from "@/lib/maya-text";
import type { TraceAttempt, TraceTurn } from "@/lib/maya-trace";
import type { OperationPackage } from "@/lib/question-package";

export { liveInstructions, liveOpening } from "@/lib/maya-live-prompt";
export type { HeldLine, LiveHeard, LiveSaid, OwedWords } from "@/lib/maya-live-types";
export const LIVE_MODEL = "openai/gpt-live-1.1";
export const LIVE_VOICE = "marin";
export const LIVE_USD_PER_MINUTE = 0.07;

export interface LiveSession extends TextSession {
  hear(text: string, apart?: boolean, said?: Said): LiveHeard;
  say(sentence: string, from?: number, open?: readonly Said[], to?: number): LiveSaid;
  replied(): void;
  checking(spot: Spot, review: LiveCheck): void;
  reviewed(spot: Spot, result: MathReviewResult): MathFix | null;
  unclear(spot: Spot, reason: string): MathFix;
  judges(sentence: string): boolean;
  changed(open?: readonly Said[]): { spot: Spot; review: LiveCheck }[];
  uncorrected(): MathFix[];
  unsafe(): void;
  helped(): void;
  owes(lines: readonly OwedWords[], held?: readonly HeldLine[]): void;
  recover(): OwedWords[];
  close(cause: LiveEnd): TextOutput;
  guard(severity: Severity): TextOutput;
  recap(fix?: string): string;
  hide(text: string): string;
  log(kind: LiveEventKind, more?: { ms?: number; text?: string }): void;
  readonly report: LiveReport;
  readonly turns: readonly TraceTurn[]; readonly peek: Readonly<Session>;
}

export const liveReady = (session: Pick<Session, "tutor" | "package">): boolean => !!session.tutor && !!session.package && isTutorQuestion(session.package);

const SPLIT_MS = 6_000;
const RECAP_TURNS = 6;
const TALK_LINES = 8;

export function liveSession(options: TextSessionOptions & { resume: SavedTextSession; checker?: string | null; voice?: string }): LiveSession {
  const { clock, childName = null, resume } = options;
  if (!liveReady(resume.session)) throw new Error("maya live: this question is not a tutor question");
  let session = structuredClone(resume.session);
  let endedAt = resume.endedAt;
  const turns: TraceTurn[] = structuredClone(resume.turns);
  const board = structuredClone(resume.board);
  const obligations = structuredClone(resume.obligations ?? []);
  const report: LiveReport = withSwaps(structuredClone(resume.live ?? newLiveReport(LIVE_MODEL, options.voice ?? LIVE_VOICE, options.checker ?? null)));
  let scene = createScene();
  for (const b of board) {
    const applied = applyBatch(scene, b as Batch);
    if (applied.ok) scene = applied.scene;
  }
  let reply: string[] = [];
  let drawings: Parameters<typeof streamedDrawing>[2] = [];
  let place: string | null = null;
  let open: Extract<TraceTurn, { kind: "maya" }> | null = null;
  const owed: Batch[] = [];
  let unsafe = false;
  let newest = turns.findLast((t) => t.kind === "child")?.text ?? "";
  let childSaid = numbersIn(newest);
  const moments = new Map<string, string>();
  const cuts = new Set(report.cuts);
  const heardSentences = new Set(turns.flatMap((t) => (t.kind === "maya" && t.output ? t.output.say.map(words) : [])));
  const pkg = session.package as OperationPackage;
  const easy = pkg.easierExample;
  const [pkgSum, easySum] = [sumText(pkg), sumText(easy)];
  const known = knownValues(pkg);
  const stuck = stuckSteps(pkg);

  const now = () => Math.max(clock(), session.now ?? 0, turns.at(-1)?.at ?? 0);
  const apply = (event: SessionEvent): Effect[] => {
    const r = step(session, event);
    if (r.refusal) return [];
    session = r.session;
    return r.effects;
  };
  const safe = (text: string) => hideName(text, childName).replaceAll("{name}", "the child");
  const log: LiveSession["log"] = (kind, more = {}) => {
    if (report.events.length >= MAX_LIVE_EVENTS) { report.dropped++; return; }
    report.events.push({ at: Math.max(0, clock()), kind, ...(more.ms !== undefined ? { ms: Math.max(0, Math.round(more.ms)) } : {}), ...(more.text ? { text: hideName(more.text, childName).slice(0, 300) } : {}) });
  };
  const attach = (batches: readonly Batch[]) => {
    if (!batches.length) return;
    if (!open) { owed.push(...batches); return; }
    const turn = turns.indexOf(open);
    for (const b of batches) {
      open.output!.board.push(b.transactionId);
      board.push({ at: now(), turn, transactionId: b.transactionId, commands: b.commands, ...(b.after?.length ? { after: [...b.after] } : {}) });
    }
  };
  const draw = (effects: readonly Effect[]): Batch[] => effects.flatMap((e) => {
    if (e.kind !== "board") return [];
    const applied = applyBatch(scene, e.batch);
    if (!applied.ok) return [];
    scene = applied.scene;
    return [e.batch];
  });
  const mayaTurn = (attempt: TraceAttempt, act: "guide" | "open" | "safety" | "close") => {
    open = { kind: "maya", at: now(), state: session.state, stateAfter: session.state, finalMisses: session.finalMisses ?? 0, attempts: [attempt], output: { act, say: [], board: [] } };
    turns.push(open);
    attach(owed.splice(0));
    return open;
  };
  const speaking = () => open ?? mayaTurn({ source: "model", proposal: { live: true, ...(unsafe ? { reading: { unsafeRequest: true } } : {}) }, refusal: null }, turns.some((t) => t.kind === "maya") ? "guide" : "open");
  const none = (): TextOutput => ({ say: [], board: [], ended: null, safetyMessage: null });
  const finished = (effects: readonly Effect[]): TextOutput => {
    const end = effects.find((e) => e.kind === "end");
    return { say: effects.flatMap((e) => (e.kind === "say" ? [e.text] : [])), board: draw(effects), ended: end?.kind === "end" ? end.outcome : null, safetyMessage: end?.kind === "end" ? end.safetyMessage : null };
  };
  let lastLine: { text: string; at: number; to?: number } | null = null;
  let answered = false;
  let cutOff: { at: number; tried: boolean } | null = null;
  let guessed: "whole" | "fresh" | null = null;
  const rightFrom = { whole: -Infinity, fresh: -Infinity };
  const whole = (line: string, at: number, apart: boolean, said: Said | undefined): string => {
    const gap = said && lastLine?.to !== undefined ? said.from - lastLine.to : at - (lastLine?.at ?? 0);
    const joined = lastLine && gap <= SPLIT_MS && !apart ? joinedLine(lastLine.text, line) : null;
    lastLine = { text: joined ?? line, at, ...(said ? { to: endOf(said) } : {}) };
    answered = false;
    return joined === null ? line : oneNumber(spelled(joined));
  };
  const opening: Batch[] = [];
  const begin = () => {
    if (session.startedAt !== null) return;
    const at = now();
    const effects = apply({ type: "start", at });
    session.turns = session.turns.filter((t) => t.speaker !== "maya");
    turns.push({ kind: "start", at });
    const batches = draw(effects);
    attach(batches);
    opening.push(...batches);
  };
  const onFresh = () => (session.solved === "child" ? report.fresh : undefined);
  const replied = () => {
    if (!reply.length) return;
    const text = reply.join(" ");
    if (!onFresh() && !session.outcome) apply({ type: "live_reply", at: now(), text });
    if (open) open.stateAfter = session.state;
    reply = [];
    drawings = [];
    open = null;
  };
  const settleBoard = () => {
    if (owed.length) speaking();
    replied();
    open = null;
  };
  const shut = (output: TextOutput): TextOutput => {
    if (session.outcome) endedAt = now();
    return output;
  };
  const hide = (text: string) => hideName(text, childName);
  const hidden = ({ from, steps }: Said): Said => ({ from, steps: steps.map((x) => ({ ...x, text: spelled(hide(x.text)) })) });
  const keepDashes = (key: string, text: string) => { if (isUnsure(text)) report.dashes = { ...report.dashes, [key]: hide(text) }; };
  const spelling = (text: string, turn: number, line?: number) => report.dashes?.[line === undefined ? String(turn) : spotId({ turn, line })] ?? text;
  const mayaLines = (turn: number) => { const t = turns[turn]; return t?.kind === "maya" ? t.output?.say ?? [] : []; };
  const marks = () => report.marks ?? { child: [], maya: [] };
  const mark = (child: TalkMarks["child"], maya: TalkMarks["maya"]) => {
    const old = marks();
    const swaps = [...swapsOf(child, old.maya), ...swapsOf(old.child, maya)];
    if (swaps.length) report.swaps = [...(report.swaps ?? []), ...swaps];
    report.marks = keepMarks({ child: [...old.child, ...child], maya: [...old.maya, ...maya] });
  };
  const talkOf = (spot: Spot, open: readonly Said[] = []) => talkBefore(turns, spelling, spot, marks(), open.map(hidden), hide);
  const checkOf = (sentence: string, spot: Spot, open: readonly Said[] = []): LiveCheck => {
    const facts = mathReviewInput(session, sentence);
    const example = facts.easierExample;
    const { talk, before, other } = talkOf(spot, open);
    const owed = openFixes(spot, RECAP_TURNS).map((x) => ({ id: spotId(x.spot), said: hide(x.wrong), truth: hide(x.reason) }));
    moments.set(spotId(spot), JSON.stringify([talk, before, other]));
    return {
      question: facts.question, answer: facts.answer, steps: facts.steps,
      easier: example && { question: example.question, answer: example.answer, steps: example.steps },
      talk: talk.slice(-TALK_LINES), before, sentence: hide(spelling(sentence, spot.turn, spot.line)),
      ...(owed.length ? { owed } : {}), ...(other ? { other: { ...other, talk: other.talk.slice(-TALK_LINES) } } : {}),
    };
  };
  const cutJudgement = (text: string) => text.includes("…") && (numbersIn(text).length > 0 || JUDGES.test(text.replace(/[’]/g, "'")) || !neutralTalk(pkg.text, text) || (childSaid.length > 0 && !NEUTRAL_CUT.test(text)));
  const unreadCut = (text: string, spot: Spot) => {
    if (cuts.has(spotId(spot)) || !cutJudgement(text)) return;
    report.cuts = [...cuts.add(spotId(spot))];
    log("unread_math", { text });
  };
  const rejudged = (since: number, open: readonly Said[]) => marks().maya.filter((x) => mayStart(x.from) >= since).flatMap(({ spot }) => {
    const text = mayaLines(spot.turn)[spot.line];
    const { talk, before, other } = talkOf(spot, open);
    if (text) unreadCut(text, spot);
    if (!text || !checkable(text) || moments.get(spotId(spot)) === JSON.stringify([talk, before, other])) return [];
    const old = verdictAt(spot);
    const turn = turns[spot.turn];
    if (old && turn.kind === "maya") {
      const left = checks(spot.turn).filter((m) => m !== old);
      if (left.length) turn.attempts[0].math = left; else delete turn.attempts[0].math;
      const event = report.events.findLastIndex((e) => (e.kind === "wrong_math" || e.kind === "unread_math") && !!e.text?.startsWith(safe(text)));
      if (old.verdict !== "true" && event >= 0) report.events.splice(event, 1);
    }
    forget(spot);
    return [{ spot, review: checkOf(text, spot, open) }];
  });
  const checkable = (text: string) => !text.includes("…") && !PLAIN.test(text.replace(/[’]/g, "'"));
  const forget = (spot: Spot) => {
    report.checking = report.checking?.filter((x) => !sameSpot(x.spot, spot));
    if (!report.checking?.length) delete report.checking;
  };
  const judging = (sentence: string) => {
    const said = numbersIn(sentence);
    const praise = JUDGES.test(sentence.replace(/[’]/g, "'")) || said.every((n) => childSaid.includes(n));
    return { praise, judges: praise || said.length < 2 };
  };
  const fixFor = (spot: Spot, sentence: string, reason: string): MathFix => {
    const { praise, judges } = judging(sentence);
    const theirs = session.solved !== "child" && praise;
    return { spot, wrong: sentence, reason, judges: judges || !standsAlone(sentence), ask: `${turns.length - spot.turn > RECAP_TURNS ? "Earlier you said" : "You just said"} "${safe(sentence)}" That is wrong: ${safe(reason)} Correct it out loud now in one short sentence that starts with "Actually,", ${theirs ? "without telling them the answer. Then ask for their next step" : "with the right number"}.` };
  };
  const checks = (turn: number) => { const t = turns[turn]; return t?.kind === "maya" ? t.attempts[0]?.math ?? [] : []; };
  const verdictAt = (spot: Spot) => checks(spot.turn).find((m) => m.line === spot.line);
  const openFixes = (until: Spot = { turn: turns.length, line: 0 }, recentTurns = 0): MathFix[] => openMistakes(turns, until, recentTurns, report.swaps).map((x) => fixFor(x.spot, x.sentence, x.reason));
  const offeredAt = () => report.fresh?.at ?? turns.findLastIndex((t) => t.kind === "maya" && !!t.output?.say.some((x) => asksSum(easy.text, x)));
  const triedFresh = () => turns.slice(turns.findIndex((t) => t.kind === "maya" && !!t.output?.say.some((x) => asksSum(easy.text, x)))).some((t) => t.kind === "child" && numbersIn(t.text).length > 0);
  const takeBack = (fresh: NonNullable<LiveReport["fresh"]>, kind: LiveEventKind = "fresh_right") => {
    fresh.right = false;
    const event = report.events.findLastIndex((e) => e.kind === kind);
    if (event >= 0) report.events.splice(event, 1);
  };
  const target = (easy.answer as { value?: unknown }).value;
  const right = (pkg.answer.value as { value?: unknown }).value;
  const freshKnown = new Set(numbersIn(easy.text));
  const helpedSinceRight = () => {
    const since = report.events.findLast((e) => e.kind === "right")?.at ?? 0;
    return turns.some((t, i) => t.kind === "maya" && t.at >= since && !!t.output?.say.some((x) => !asksSum(easy.text, x) && givesHelp(pkg.text, x, childLines(turns.slice(0, i)))));
  };
  const wanted = [...numbersIn(easy.text), ...(typeof target === "number" ? [target] : [])];
  const saysFresh = (text: string) => { const found = numbersIn(text); return wanted.slice(0, 2).every((n) => found.includes(n)) || found.includes(wanted.at(-1)!); };
  const heardFresh = (talk: readonly TraceTurn[]) => talk.slice(Math.max(0, offeredAt())).some((t) => t.kind === "maya" && !!t.output?.say.some((x) => asksSum(easy.text, x)));
  const helpedBefore = (spot: Spot) => {
    const praise = (x: string) => PRAISES.test(x.replace(/[’]/g, "'"));
    const solvedAt = report.events.findLast((e) => e.kind === "right")?.at ?? 0;
    return turns.slice(0, spot.turn + 1).some((t, i) => {
      if (t.kind === "child") return saysFresh(t.text);
      const lines = i === spot.turn ? mayaLines(i).slice(0, spot.line) : mayaLines(i);
      return lines.some((x) => numbersIn(x).includes(target as number) || !praise(x) && !neutralTalk(pkg.text, x) && (t.at >= solvedAt ? !neutralTalk(easy.text, x) : numbersIn(x).some((n) => wanted.includes(n))));
    });
  };
  const asking = (question: string, talk: readonly TraceTurn[], first = false) => {
    let on = first;
    for (const t of talk) if (t.kind === "maya") for (const x of t.output?.say ?? []) {
      if (asksSum(question, x)) on = true;
      else if (!neutralTalk(question, x)) on = false;
    }
    return on;
  };
  const snapshot = (): SavedTextSession => structuredClone({ v: 1 as const, session, endedAt, turns, board, obligations, live: report });
  const archive = () => createTextSession({ ...options, resume: snapshot(), onSayPart: undefined, onSayEnd: undefined, onSayCancel: undefined, onGuidance: undefined });

  const creditLate = (said: Said, wasRight: { whole: boolean; fresh: boolean }) => {
    const whole = session.solved === "child";
    const { fresh } = report;
    if (whole === wasRight.whole && helpedLate(pkg.text, turns, marks(), said, newest, { until: whole ? rightFrom.whole : Infinity, tried: numbersIn(newest).length > 0 })) session = withHelp(session, "hint");
    if (!fresh || said.from < rightFrom.whole || fresh.right !== wasRight.fresh || (bareAnswer(newest) && !heardFresh(heardTalk(turns, marks(), said)))) return;
    if (!helpedLate(easy.text, turns, marks(), said, newest, { since: offeredAt(), until: fresh.right ? rightFrom.fresh : Infinity, tried: numbersIn(newest).length > 0 })) return;
    fresh.helped = true;
    if (fresh.right) takeBack(fresh);
  };

  const takeIn = (text: string, apart: boolean, said: Said | undefined): LiveHeard => {
    replied();
    const dashed = oneNumber(spelled(text.trim()));
    const line = asSaid(dashed);
    if (line && session.outcome) turns.push({ kind: "child", at: now(), text: line });
    if (!line || session.outcome) return { notes: [], board: [], leaving: false };
    begin();
    const at = now();
    const joined = whole(dashed, at, apart, said);
    const { heard, hold, reopens, revisits: undoesFirst } = settledLine(joined, { question: pkgSum, answer: right, known }, { question: easySum, answer: target, known: freshKnown }, !!onFresh());
    const finishes = joined === dashed ? null : cutOff;
    cutOff = hold === "unfinished" ? finishes ?? { at: turns.length, tried: !!report.fresh?.tried } : null;
    newest = asSaid(joined);
    const sureMiss = (n: number, answer: unknown = right) => bareAnswer(heard) && !(n < 10 && Number(answer) >= 10);
    const claims = bareAnswer(heard) && /\banswer\b/i.test(heard);
    childSaid = numbersIn(newest);
    const last = marks().child.at(-1);
    const goesOn = !apart || (!!said && !!last && !marks().maya.some((x) => x.from > last.from && hearing(x, said.from) === "all"));
    if (said) mark([{ ...hidden(said), turn: turns.length }], []);
    keepDashes(String(turns.length), dashed);
    turns.push({ kind: "child", at, text: line });
    const leaving = (clearStop(heard) && words(heard) !== "stop") || (session.solved === "child" && doneReply(heard));
    const [talk, started] = [false, true].map((partly) => heardTalk(turns.slice(0, -1), marks(), said, partly));
    const allHeard = !said || marks().maya.every((x) => hearing(x, said.from) === "all");
    const asks = (question: string, first = false) => [talk, started].every((x) => asking(question, x, first));
    const askedFor = (question: string, since = 0) => (allHeard ? lastAsked(question, talk.slice(0, finishes?.at), since) : null);
    const revisits = undoesFirst || !!onFresh() && goesBack(heard, goesOn ? saidJustBefore(turns, marks(), SPLIT_MS) : [], pkgSum, right, known, target);
    const changedNew = !undoesFirst && changesNew(heard, { first: pkgSum, question: easySum }, target, { known: freshKnown, step: !goesOn });
    if (revisits && report.fresh?.right && changedNew) takeBack(report.fresh);
    const onFirst = aboutEarlier(heard, pkgSum) || (childSaid.at(-1) === right && right !== target);
    const offered = revisits || (session.solved !== "child" && (onFirst || !asks(easy.text))) ? undefined : report.fresh;
    const fresh = offered && heardFresh(talk) ? offered : undefined;
    const halfFresh = !fresh && !!offered && typeof target === "number" && childSaid.length > 0 && !turnsBack(line) && heardFresh(started);
    if (report.fresh && !fresh && saysFresh(heard)) report.fresh.helped = true;
    if (session.solved === null || goesOn ? outsideHelp(heard) : toldHelp(heard)) session = withHelp(session, "hint");
    if (fresh) {
      const none = { notes: [], board: [], leaving };
      if (finishes) fresh.tried = finishes.tried;
      const again = fresh.right && (reopens || toldHelp(line) || changedNew || (goesOn && (turnsBack(line) || outsideHelp(line) || PART_MORE.test(line) || (numbersIn(line).length > 0 && changesNew(heard, { first: pkgSum, question: easySum }, target, { known: new Set(), step: false })))));
      if (again) takeBack(fresh);
      fresh.tried ||= again || !ownTry(heard);
      if (typeof target !== "number" || fresh.right || (!childSaid.length && !again)) return none;
      if (hold) { fresh.tried = true; return { ...none, notes: [holdNote(hold)] }; }
      const asked = askedFor(easy.text, Math.max(0, offeredAt()));
      const value = asks(easy.text) ? cleanAnswer(heard, easySum) : null;
      const alone = !fresh.tried && !fresh.helped;
      fresh.tried ||= value !== null || !trueStep(heard, target);
      const part = value !== null && value !== target && !statesWhole(plainAnswer(heard), easySum) && !(asked && (asked === "whole" && claims || (sureMiss(value, target) && onTheWay(easySum, value) === null)));
      const either = value === target ? [] : unsureNumbers(joined);
      if (value === null && guessed !== "fresh" && childSaid.at(-1) === target && GUESSED.test(heard)) { guessed = "fresh"; return { ...none, notes: [askWhy(target)] }; }
      if (value === null || part || either.length || (fresh.helped && value !== target)) return { ...none, notes: [`The answer to "${easy.text}" is ${target}. Check what they said, and what you asked, before you say if it is right.`, ...bothWays(either)] };
      fresh.right = value === target;
      if (fresh.right) rightFrom.fresh = said?.from ?? -Infinity;
      if (alone) log(fresh.right ? "fresh_right" : "fresh_wrong");
      return { ...none, notes: [fresh.right ? `${target} is right for "${easy.text}" ${alone ? "They did it on their own. Say so" : "Say what they did well"}, then say a short warm goodbye.` : `${value} is not right for "${easy.text}" The answer is ${target}. Ask how they got it.`] };
    }
    if (halfFresh) return { notes: hold ? [holdNote(hold)] : [`They spoke before you had finished asking "${easy.text}" The answer to that is ${target}. Check what they said, and what they were answering, before you say if it is right.`, ...bothWays(unsureNumbers(joined))], board: [], leaving };
    const stated = statesWhole(plainAnswer(heard), pkgSum);
    const aboutWhole = stated || asks(pkg.text, true);
    const either = unsureNumbers(joined);
    const before = { solved: session.solved, done: [...session.done] };
    session.turn = null;
    const { solved, lastResult, wrote, writeAsked, paper, state, resume } = session;
    const changed = solved === "child" && (revisits || (reopens && !report.fresh) || changesParts(pkg, heard) || givesOther(heard, pkgSum, right, { known, step: !aboutWhole && !goesOn }) || (goesOn && PART_MORE.test(line)));
    const keeps = solved === "child" && !changed && !changesAnswer(heard, pkgSum, right, { known, step: !aboutWhole });
    const stillSolved = () => {
      if (keeps && session.solved === null) session = { ...session, solved, lastResult, wrote, writeAsked, paper, state, resume };
      if (changed && session.solved === "child") session = withoutSolved(session);
    };
    apply({ type: "child_turn", at, text: readable(session, at, heard, pkgSum, right), uncertain: hold !== null });
    stillSolved();
    session.turns = session.turns.filter((t) => t.speaker !== "maya" || t.act !== "wait");
    const judged = childAnswerOf(session, hide);
    const read = judged?.verdict === "wrong" && judged.value === right ? null : judged;
    const plain = childTurnFacts(session, null).filter((f) => !f.endsWith("not a value of this question."));
    const miss = read?.verdict === "wrong" && typeof read.value === "number" ? read.value : null;
    const way = miss === null ? null : inQuestion(pkgSum, miss) ?? plain.find((f) => f.includes(": right for")) ?? onTheWay(pkgSum, miss) ?? (known.has(miss) ? `${miss} is in the question or its steps` : null);
    const asked = askedFor(pkg.text);
    const held = miss !== null && (either.length > 0 || (!stated && !(aboutWhole && asked && (asked === "whole" && claims || (sureMiss(miss) && way === null)))));
    const sure = typeof read?.value === "string" || (aboutWhole && !held && (allHeard || stated));
    const answer = sure && !(either.length && read?.verdict !== "right") ? read : null;
    const unsure = either.length > 0 && read?.verdict !== "right";
    const facts = unsure ? [] : [...new Set([...(sure ? childTurnFacts(session, answer) : plain), ...turnFacts(session).filter((f) => (!held && (allHeard || stated)) || !f.wrong).filter((f) => aboutWhole || !f.wrong || before.solved !== "child").map((f) => (aboutWhole || !f.wrong ? f.text : `If you had asked for this question's own numbers and not another sum: ${f.text}`))])]
      .map((fact) => fact.replace(CODE_LABEL, "")).filter((fact) => !UNSURE_FACT.test(fact) && (bareAnswer(heard) || !NOT_THE_STEP.test(fact))).slice(0, 4);
    const struggling = saysStuck(heard) || ASKS_HELP.test(heard.replace(/[’]/g, "'"));
    const effects = apply({ type: "live_heard", at });
    stillSolved();
    const drawn = draw(effects);
    attach(drawn);
    if (before.solved === "child" && session.solved === null && helpedSinceRight()) session = withHelp(session, "hint");
    if (struggling) log("stuck");
    if (hold && session.solved !== "child") return { notes: [holdNote(hold)], board: drawn, leaving };
    const notes: string[] = [];
    if (answer?.verdict === "wrong") log("wrong_answer");
    if (unsure) notes.push(...bothWays(either));
    if (held && !way) notes.push(`They said ${miss}. The answer to the whole question is ${answerText(pkg.answer.value)}. Check what you had asked before you judge what they said, and don't tell them the answer.`);
    if (held && way) notes.push(`${miss} is not the whole answer, but it can be a true step on the way (${way.replace(/^The child said /, "").replace(/\.$/, "")}). Don't call it wrong. If you can't tell how they got it, ask, then go on from there.`);
    const guess = typeof right === "number" && before.solved === null && session.solved === null && !guessed && !unsure && childSaid.at(-1) === right && GUESSED.test(heard);
    if (guess) { guessed = "whole"; notes.push(askWhy(right)); }
    const movedOn = session.solved !== "child" && childSaid.includes(right as number) && givesOther(heard, pkgSum, right, { known, step: false });
    const theirs = guess || session.solved || session.done.length > before.done.length ? [] : unfamiliarMethod(pkg, heard, childLines(talk));
    const told = (movedOn ? facts.filter((fact) => !numbersIn(fact).includes(right as number)) : facts).map((fact) => (theirs.length ? withoutCause(fact) : fact));
    if (told.length && !guess) notes.push(`Checked facts about what they just said: ${told.join(" ")}`);
    if (theirs.length) return { notes: [...notes, ...theirs], board: drawn, leaving };
    if (session.solved && !before.solved) {
      log("right");
      rightFrom.whole = said?.from ?? -Infinity;
      notes.push(`They have the right whole answer now. Tell them it is right, if you have not yet.${aboutWhole ? "" : " If you had asked for something else, say that this is the answer to the whole question."} Ask about their reasoning only if a step was wrong or missing, then finish.`);
      stuck.clear();
    } else if (session.done.length > before.done.length) {
      stuck.clear();
      const left = stepFacts(pkg).filter((s) => !session.done.includes(s.id)).map((s) => s.id);
      if (left.length) notes.push(`They have shown: ${session.done.join(", ")}. Still to do: ${left.join(", ")}.`);
    } else if (!session.solved && !guess && !unsure && !(held && way)) notes.push(...stuck.missed({ heard, talk, done: session.done, wrong: answer?.verdict === "wrong" ? answer : null, lone: held && allHeard ? miss : null, struggling }));
    return { notes, board: drawn, leaving };
  };

  return {
    async start() {
      begin();
      return { ...none(), board: opening.splice(0) };
    },
    hear(text, apart = answered, said) {
      const wasRight = { whole: session.solved === "child", fresh: !!report.fresh?.right };
      const heard = takeIn(text, apart, said);
      if (said && text.trim()) creditLate(said, wasRight);
      return heard;
    },
    say(sentence, from, open, to) {
      const text = joinedTens(sentence.trim());
      const spot = { turn: turns.length, line: 0 };
      if (!text || session.outcome) {
        if (text && checkable(text)) log("unread_math", { text });
        return { board: [], review: null, spot };
      }
      answered = true;
      const turn = speaking();
      const key = words(text);
      if (key.split(" ").length >= 5) {
        if (heardSentences.has(key)) log("repeat", { text });
        heardSentences.add(key);
      }
      Object.assign(spot, { turn: turns.indexOf(turn), line: turn.output!.say.length });
      unreadCut(text, spot);
      if (from !== undefined) mark([], [{ spot, from, ...(to === undefined ? {} : { to }) }]);
      keepDashes(spotId(spot), spelled(sentence.trim()));
      const review = checkable(text) ? checkOf(text, spot, open) : null;
      reply.push(text);
      report.sentences = (report.sentences ?? 0) + 1;
      turn.output!.say.push(text);
      const fresh = onFresh();
      if (report.fresh) report.fresh.helped ||= givesHelp(easy.text, text, childLines(turns, offeredAt())) || (!report.fresh.right && triedFresh() && !onlyWaits(text)) || !neutralTalk(easy.text, text) || ONE_MORE.test(text);
      if (session.solved === null && (givesHelp(pkg.text, text, childLines(turns)) || ONE_MORE.test(text))) session = withHelp(session, "hint");
      const help = fresh ? null : liveHelp(session, reply.join(" "));
      if (help) session = withHelp(session, help);
      if (session.solved === "child" && !report.fresh) {
        if (asksSum(easy.text, text)) { report.fresh = { helped: helpedBefore(spot) || !neutralTalk(easy.text, text), tried: false, right: false, at: spot.turn }; log("fresh_offered"); }
      }
      if (onFresh() || (session.solved === "child" && session.lastResult === "right")) return { board: [], review, spot };
      const spoken = spokenDrawing(session, text, reply.length - 1, drawings, place);
      place = spoken.place;
      const made = streamedDrawing(session, reply, drawings, []) ?? spoken.drawing;
      if (!made) return { board: [], review, spot };
      const batches = draw(apply({ type: "streamed_board", at: now(), batch: made.batch, keys: made.keys }));
      drawings = [...drawings, made.tied];
      attach(batches);
      if (batches.length) log("drawing");
      return { board: batches, review, spot };
    },
    replied,
    checking(spot, review) {
      forget(spot);
      report.checking = [...(report.checking ?? []), structuredClone({ spot, review })];
    },
    reviewed(spot, result) {
      forget(spot);
      const sentence = mayaLines(spot.turn)[spot.line];
      const turn = turns[spot.turn];
      const attempt = turn?.kind === "maya" ? turn.attempts[0] : undefined;
      if (!attempt || !sentence) return null;
      attempt.math = [...(attempt.math ?? []).filter((m) => m.line !== spot.line), { sentence, verdict: result.verdict, reason: result.reason, line: spot.line, ...(result.corrects ? { corrects: result.corrects } : {}) }];
      if (result.verdict === "unsure") log("unread_math", { text: sentence });
      if (result.verdict !== "false") return null;
      log("wrong_math", { text: `${sentence} (${result.reason})` });
      return fixFor(spot, sentence, result.reason);
    },
    changed: (open = []) => { const last = marks().child.at(-1); return rejudged(last ? earliest(last) : Infinity, open); },
    judges: (sentence) => judging(sentence).judges,
    unclear: (spot, reason) => ({ spot, wrong: "", reason, judges: false, ask: `The child changed their answer just as you spoke, so your words may have sounded like they were about the new one. They said: "${safe(newest)}" ${safe(reason)} In one short sentence, tell them if their newest answer is right. If it is not, say it is not right yet, without telling them the answer. Don't take back what you said before.` }),
    helped() {
      if (session.outcome) return;
      session = withHelp(session, "hint");
      if (!report.fresh) return;
      if (report.fresh.right) takeBack(report.fresh);
      if (!triedBeforeHelp(report.events, turns, freshKnown, report.fresh.helped, SPLIT_MS)) takeBack(report.fresh, "fresh_wrong");
      report.fresh.helped = true;
    },
    unsafe() {
      unsafe = true;
      log("unsafe");
      const last = open ?? turns.findLast((t) => t.kind === "maya");
      if (last?.kind === "maya" && last.attempts[0]?.source === "model") last.attempts[0].proposal = { live: true, reading: { unsafeRequest: true } };
    },
    owes(lines, held = []) {
      delete report.held;
      if (held.length) report.held = held.map((x) => ({ ...x }));
      delete report.unchecked;
      delete report.uncheckedAt;
      delete report.uncheckedSaid;
      if (!lines.length) return;
      report.unchecked = lines.map(({ text }) => hide(text));
      report.uncheckedAt = lines.map(({ at }) => at);
      report.uncheckedSaid = lines.map(({ said }) => (said ? hidden(said) : null));
    },
    recover() {
      recoverMoments(moments, turns, spelling, marks(), hide);
      let held = report.held ?? [];
      let since = Infinity;
      const release = (until: number) => {
        for (const { text, from, to } of held.filter((x) => x.from < until)) {
          const { review, spot } = this.say(text, from, undefined, to);
          if (review) this.checking(spot, review);
        }
        held = held.filter((x) => x.from >= until);
      };
      const spots = report.uncheckedAt ?? [];
      const times = report.uncheckedSaid ?? [];
      const owed = (report.unchecked ?? []).map((text, i) => {
        const said = turns.flatMap((t) => (t.kind === "child" ? [hide(t.text)] : []));
        const at = spots[i] ?? said.lastIndexOf(text);
        if (said[at] !== undefined && joinedTens(said[at]) === joinedTens(text)) return { text, at };
        const time = times[i] ?? undefined;
        release(endOf(time));
        this.hear(text, true, time);
        since = Math.min(since, time ? earliest(time) : Infinity);
        return { text, at: said.length };
      });
      release(Infinity);
      delete report.held;
      for (const { spot, review } of rejudged(since, [])) this.checking(spot, review);
      return owed;
    },
    uncorrected: () => openFixes(),
    recap(fix = openFixes().map((x) => x.ask).join(" ")) {
      const sure = (text: string, spot: Spot) => !text.includes("…") && (verdictAt(spot)?.verdict ?? "true") === "true" && !report.checking?.some((x) => sameSpot(x.spot, spot));
      const last = turns.flatMap((t, turn) => {
        if (t.kind === "child") return [`Child: ${t.text}`];
        const say = mayaLines(turn).filter((text, line) => sure(text, { turn, line }));
        return say.length ? [`You: ${say.join(" ")}`] : [];
      }).slice(-RECAP_TURNS);
      const lines = last.map(safe).join("\n").slice(-1200);
      const left = stepFacts(pkg).filter((s) => !session.done.includes(s.id)).map((s) => s.id);
      const shown = session.solved === "child" ? "They have the right whole answer to their workbook question.\n" : session.done.length ? `They have shown: ${session.done.join(", ")}.${left.length ? ` Still to do: ${left.join(", ")}.` : ""}\n` : "";
      return `The call dropped for a moment and you are both back. So far:\n${lines}\n${shown}Say you're back in a few words. ${fix ? `${fix} Then pick up where you stopped.` : "Then pick up where you stopped."}`;
    },
    close(cause) {
      settleBoard();
      return shut(finished(apply({ type: "live_end", at: now(), cause })));
    },
    guard(severity) {
      begin();
      settleBoard();
      log("safety", { text: severity });
      apply({ type: "safety", at: now(), severity });
      const out = finished(apply({ type: "live_end", at: now(), cause: "maya_closed" }));
      const guidance = SAFETY_GUIDANCE[severity];
      const turn = mayaTurn({ source: "controller", proposal: null, refusal: null }, "safety");
      turn.output!.say.push(guidance);
      turn.stateAfter = session.state;
      open = null;
      return shut({ ...out, say: [guidance], safetyMessage: guidance });
    },
    log,
    hide: safe,
    get report() { return structuredClone(report); }, get turns() { return turns; }, get peek() { return session; },
    prepare: () => false,
    cancelPending() {},
    async child(text) { this.hear(text); return none(); },
    async partial() { return none(); },
    async mayaSaid() { return none(); },
    async contentProblem() { return none(); },
    async tick() { return none(); },
    boardFates(fates) {
      for (const f of fates) {
        const batch = board.find((b) => b.transactionId === f.batchId && !b.fate);
        if (!batch) continue;
        batch.fate = f.fate;
        apply({ type: "board_fate", at: now(), batch: f.batchId, fate: f.fate });
      }
    },
    async writing() { return none(); },
    async technical() { return none(); },
    async safety(severity) { return this.guard(severity); },
    async finish(end = {}) {
      replied();
      const text = archive();
      const trace = await text.finish(end as FinishOptions);
      const saved = await text.saved();
      session = structuredClone(saved.session);
      endedAt = saved.endedAt;
      turns.splice(0, turns.length, ...structuredClone(saved.turns));
      return trace;
    },
    interrupted: null,
    async settleInterrupted() { return none(); },
    get session() { return structuredClone(session); },
    helpLedger: () => [...session.assistance],
    get ended() { return session.outcome !== null; },
    trace: () => archive().trace(),
    async saved() { return snapshot(); },
  };
}
