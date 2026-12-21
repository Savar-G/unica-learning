import {
  answer,
  context,
  createLesson,
  diagnose,
  equation,
  hasNext,
  move,
  point,
  readMove,
  type Lesson,
  type Move,
} from "./lesson";
import { interpret, subtractionStep } from "./spoken";
import type { Problem } from "./shared";

type Voice = { think(message: string): void; reply(instructions: string): void };
type BoardMessage =
  { kind: "activity" } | { kind: "availability"; enabled: boolean } | { kind: "move"; revision: number; action: Move };

export function boardMessage(value: unknown): BoardMessage | null {
  if (!value || typeof value !== "object" || !("kind" in value)) return null;
  if (value.kind === "activity") return { kind: "activity" };
  if (value.kind === "availability" && "enabled" in value && typeof value.enabled === "boolean")
    return { kind: "availability", enabled: value.enabled };
  if (value.kind !== "move" || !("revision" in value) || typeof value.revision !== "number" || !("action" in value))
    return null;
  const action = readMove(value.action);
  return action ? { kind: "move", revision: value.revision, action } : null;
}

export class LessonRoom {
  state: Lesson;
  voice?: Voice;
  private available = true;
  private opening: "silent" | "listening" | "greeted" | "done" = "done";
  private openingWords = "";
  private lastActivity = 0;
  private prompted = false;
  private response = "";
  private responseDelay = 700;
  private debounce = 0;
  private dirty = false;
  private speaking = false;
  private speechRevision?: number;
  private previewAdvice = "";
  private tradeDuringSpeech = false;
  private pending = new Set<string>();
  private advice = new AbortController();
  get adviceSignal() {
    return this.advice.signal;
  }
  get canCoach() {
    return this.available && !this.state.quiet;
  }
  private invalidateAdvice() {
    this.advice.abort();
    this.advice = new AbortController();
  }
  constructor(
    problem: Problem,
    private show: (s: Lesson) => void,
    private now = () => performance.now(),
  ) {
    this.state = createLesson(problem);
    this.touch();
  }
  private touch() {
    this.lastActivity = this.now();
  }
  listenFirst() {
    this.opening = this.state.revision === 0 ? "silent" : "done";
    this.touch();
  }
  said(delta: string) {
    if (this.opening === "done") return;
    this.openingWords = (this.openingWords + delta).slice(-300);
    if (/\b(?:minus|plus|subtract|add|tens|ones|blocks|start|first|try|notice|\d+)\b/i.test(this.openingWords))
      this.opening = "done";
  }
  private publish(next: Lesson) {
    this.invalidateAdvice();
    this.state = next;
    this.show(next);
    this.dirty = true;
    this.touch();
  }
  private flush() {
    if (this.dirty) {
      this.voice?.think("Current shared board. Supersedes all earlier math and board state. " + context(this.state));
      this.dirty = false;
    }
  }
  receive(event: BoardMessage) {
    this.touch();
    this.invalidateAdvice();
    if (event.kind === "availability") {
      this.available = event.enabled;
      if (!event.enabled && this.opening === "greeted") this.opening = "done";
      this.response = "";
      return;
    }
    this.opening = "done";
    this.response = "";
    if (event.kind === "activity") return;
    if (event.revision !== this.state.revision) {
      this.show(this.state);
      return;
    }
    const { action } = event;
    const previous = this.state;
    const next = move(previous, action);
    if (next === previous) {
      this.show(previous);
      return;
    }
    if (
      this.speaking &&
      previous.spoken === undefined &&
      this.speechRevision === previous.revision &&
      action.kind === "trade" &&
      next.traded
    )
      this.tradeDuringSpeech = true;
    this.prompted = false;
    this.publish(next);
    this.debounce = this.now() + 300;
    if (action.kind === "quiet") {
      this.flush();
      return;
    }
    if (action.kind === "tile" || action.kind === "reset" || action.kind === "undo") return;
    this.flush();
    if (next.quiet || !this.available || (action.kind === "trade" && this.speaking)) return;
    this.responseDelay = action.kind === "trade" ? 700 : action.kind === "answer" ? 350 : 200;
    if (next.solved)
      this.response = hasNext(next)
        ? "The answer is verified. Recognize the result briefly and offer the visible independent problem once. Skip the recap and wait."
        : "Recognize completion of the set with one specific observation. Stop here.";
    else if (action.kind === "next")
      this.response = "Introduce the new question briefly. Give them space for an independent attempt. No hint.";
    else if (action.kind === "answer")
      this.response =
        "Use the latest checked attempt and board. Test the suspected misunderstanding with one small question. Never reveal the answer. If the approach has failed, change it.";
    else if (action.kind === "trade")
      this.response = next.traded
        ? "The trade is complete. If already explained, leave space to work. Otherwise draw attention to one next step and wait."
        : "The trade did not happen. Explain the board message briefly in your own words. " + next.message;
    else
      this.response =
        "The learner asked for help. Use the highlighted visual to explain one small idea, without giving the answer.";
  }
  speech(started: boolean) {
    this.speaking = started;
    if (started) this.speechRevision = this.state.revision;
    this.touch();
    if (started) {
      this.invalidateAdvice();
      this.previewAdvice = "";
      this.tradeDuringSpeech = false;
      if (this.opening !== "done") this.opening = "listening";
      this.response = "";
      this.flush();
      this.prompted = false;
    }
  }
  private accepts(revision: number | undefined, intent: ReturnType<typeof interpret>) {
    return (
      this.available &&
      !this.state.quiet &&
      (revision === undefined ||
        revision === this.state.revision ||
        (this.tradeDuringSpeech && intent === "stuck" && revision + 1 === this.state.revision))
    );
  }
  preview(transcript: string) {
    const s = this.state;
    const intent = interpret(s, transcript);
    if (!this.speaking || s.solved || !this.accepts(this.speechRevision, intent)) return;
    const step = subtractionStep(s, intent);
    const advice =
      step?.advice ??
      (intent === "stuck"
        ? s.slow
          ? "Slow down. Let the learner finish. If still stuck, demonstrate just this observation a different way, then pause."
          : "Slow down. Let the learner finish. If still confused, ask about just one visible quantity without supplying it. Wait. Do not list steps."
        : "");
    if (advice && this.previewAdvice !== advice) {
      this.previewAdvice = advice;
      this.voice?.think("If the learner finishes this thought without correcting it: " + advice);
    }
  }
  heard(transcript: string) {
    const s = this.state;
    const revision = this.speechRevision;
    this.speechRevision = undefined;
    const intent = interpret(s, transcript);
    if (!this.accepts(revision, intent)) return;
    if (this.opening !== "done") {
      const greeting =
        /^(?:(?:hi|hey|hello)(?: (?:there|maya))?|(?:good )?(?:how's it going|how are you|what are we doing(?: here)?|what's the question))$/i;
      const text = transcript
        .replace(/’/g, "'")
        .replace(/[,.!?\s]+/g, " ")
        .trim();
      this.opening = greeting.test(text) ? "greeted" : "done";
    }
    if (!intent) return;
    this.response = "";
    if (intent === "declined") {
      this.prompted = true;
      this.voice?.think(
        "Learner declined. Respect that. Leave the option available silently. No recap, no repeat invitation.",
      );
      return;
    }
    if (intent === "next") {
      const next = move(s, { kind: "next" });
      if (next === s) return;
      this.publish(next);
      this.prompted = false;
      this.flush();
      return;
    }
    if (intent === "correct") {
      this.publish({ ...s, slow: false, revision: s.revision + 1, spoken: answer(s), focus: "none", message: "" });
      this.flush();
      return;
    }
    const step = subtractionStep(s, intent);
    if (step) {
      if (s.focus !== step.focus || s.slow || s.spoken !== undefined) this.publish(point(s, step.focus));
      this.prompted = true;
      this.flush();
      this.voice?.think(step.advice);
      return;
    }
    if (intent === "stuck") {
      const tens = s.traded && (s.add || s.ones.length === s.right % 10);
      this.publish({ ...point(s, tens ? "tens" : "ones"), slow: true });
      this.prompted = true;
      this.flush();
      if (!this.previewAdvice)
        this.voice?.think(
          s.slow
            ? "Slow down. Demonstrate the same observation a different way, then pause."
            : "Slow down. Use the highlighted column for a single observation. Wait before you demonstrate anything else.",
        );
      return;
    }
    if (intent === "recount") {
      if (!s.add && s.traded && !s.slow) {
        this.publish({ ...point(s, "ones"), slow: true });
        this.flush();
      }
      this.voice?.think("Help them recount just the highlighted group. Leave the whole answer for later.");
      return;
    }
    if (s.spoken !== undefined || s.slow)
      this.publish({ ...s, slow: false, focus: "none", spoken: undefined, revision: s.revision + 1 });
    const current = this.state;
    if (intent === "regroup" && !s.traded) {
      this.publish(point(current, "trade"));
    }
    this.flush();
    if (intent === "counted") {
      this.voice?.think("The visible count matches. Build on it with one small next step, then pause.");
      return;
    }
    const advice =
      intent === "intermediate"
        ? "Possible correct intermediate quantity. Relate it to the question you just asked. Do not grade the whole problem."
        : intent === "regroup"
          ? "Partial understanding. Connect the learner's terminology to exchanging a ten, and trace where it comes from."
          : "If this is a whole answer, investigate this possible error: " + intent + ". Do not assume their strategy.";
    this.voice?.think(advice);
  }
  reasoning(id: string, running: boolean) {
    if (running) this.pending.add(id);
    else this.pending.delete(id);
    this.touch();
  }
  audio(samples: Int16Array, learner: boolean) {
    let energy = 0;
    for (let i = 0; i < samples.length; i += 8) energy += samples[i] * samples[i];
    if (energy > (samples.length / 8) * (learner ? 450 : 110) ** 2) {
      if (this.opening === "silent" || (learner && this.opening === "greeted")) this.opening = "listening";
      this.touch();
      if (learner) this.response = "";
    }
  }
  tick() {
    const now = this.now();
    if (now >= this.debounce) this.flush();
    const s = this.state;
    if (!this.available || s.quiet || this.speaking || this.pending.size) return;
    const elapsed = now - this.lastActivity;
    if (this.opening === "silent" || this.opening === "greeted") {
      if (elapsed >= (this.opening === "silent" ? 5000 : 1400)) {
        this.opening = "done";
        this.prompted = true;
        this.voice?.reply(
          "If the learner is still silent and the problem hasn't been introduced, name " +
            equation(s) +
            " and invite their first idea in one short question. Skip introductions and hints. Yield immediately if they speak.",
        );
      }
      return;
    }
    if (this.response && elapsed >= this.responseDelay) {
      this.voice?.reply(this.response);
      this.response = "";
      this.touch();
      return;
    }
    if (s.solved || s.slow || s.spoken !== undefined || this.prompted) return;
    const delay = s.round
      ? 28000
      : s.attempts.length
        ? 10000
        : s.traded || s.tens.length + s.ones.length
          ? 20000
          : 15000;
    if (elapsed < delay) return;
    this.prompted = true;
    if (!s.round) this.publish(move(s, { kind: "hint" }));
    else this.publish({ ...s, revision: s.revision + 1, message: "Need a hand? You can ask for a hint." });
    this.flush();
    this.voice?.reply(
      s.round
        ? "Offer help once without giving a hint. Wait for a request."
        : "There has been a real pause. Check in gently using the current board. One short thought, then wait.",
    );
  }
  tool(args: unknown) {
    const s = this.state;
    if (!args || typeof args !== "object" || !("action" in args)) return "Invalid board action.";
    if (args.action === "read") return context(s);
    if (!("revision" in args) || args.revision !== s.revision)
      return "Board changed. Discard stale advice. " + context(s);
    if (
      args.action === "check" &&
      "answer" in args &&
      typeof args.answer === "number" &&
      Number.isInteger(args.answer) &&
      args.answer >= 0 &&
      args.answer <= 99
    )
      return JSON.stringify({
        verdict: diagnose(s, args.answer),
        board: context(s),
        note: "Spoken answer only. The learner controls confirmation and practice.",
      });
    if (args.action === "tens" || args.action === "ones" || args.action === "trade" || args.action === "example") {
      if (!this.available || s.quiet || s.slow || s.solved || s.spoken !== undefined)
        return "No drawing now. " + context(s);
      this.response = "";
      this.publish(point(s, args.action));
      this.flush();
      return context(this.state);
    }
    return "Unknown action. " + context(s);
  }
}
