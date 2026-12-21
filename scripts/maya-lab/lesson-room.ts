import { context, createLesson, diagnose, move, point, readMove, type Lesson, type Move } from "./lesson";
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
  private waitingForFirstTurn = false;
  private lastActivity = 0;
  private prompted = false;
  private response = "";
  private responseDelay = 700;
  private debounce = 0;
  private dirty = false;
  private speaking = false;
  private pending = new Set<string>();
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
    this.waitingForFirstTurn = true;
    this.touch();
  }
  private publish(next: Lesson) {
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
    if (event.kind === "availability") {
      this.available = event.enabled;
      this.response = "";
      return;
    }
    this.waitingForFirstTurn = false;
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
    this.prompted = false;
    this.publish(next);
    this.debounce = this.now() + 300;
    if (action.kind === "quiet") {
      this.flush();
      return;
    }
    if (action.kind === "tile" || action.kind === "reset" || action.kind === "undo") return;
    this.flush();
    if (next.quiet || !this.available) return;
    this.responseDelay = action.kind === "hint" || action.kind === "example" ? 200 : 700;
    if (next.solved)
      this.response =
        "Acknowledge the checked solution. Ask about the learner's strategy or invite one independent follow-up using the next button. Do not advance for them.";
    else if (action.kind === "next")
      this.response = "Introduce the new question briefly. Give them space for an independent attempt. No hint.";
    else if (action.kind === "answer")
      this.response =
        "Use the latest checked attempt and board. Test the suspected misunderstanding with one small question. Never reveal the answer. If the approach has failed, change it.";
    else if (action.kind === "trade")
      this.response =
        "The trade is complete. If already explained, leave space to work. Otherwise draw attention to one next step and wait.";
    else
      this.response =
        "The learner asked for help. Use the highlighted visual to explain one small idea, without giving the answer.";
  }
  speech(started: boolean) {
    this.speaking = started;
    this.touch();
    if (started) {
      this.waitingForFirstTurn = false;
      this.response = "";
      this.flush();
      this.prompted = false;
    }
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
      this.waitingForFirstTurn = false;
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
    if (this.waitingForFirstTurn) {
      if (elapsed >= 5000) {
        this.waitingForFirstTurn = false;
        this.prompted = true;
        this.voice?.reply(
          "If the learner is still silent, invite a first idea about the visible problem in one short question. Skip the introduction, then wait. Yield immediately if they speak.",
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
    if (s.solved || this.prompted) return;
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
        note: "Spoken answer only. The learner confirms in the answer box.",
      });
    if (args.action === "tens" || args.action === "ones" || args.action === "trade" || args.action === "example") {
      if (!this.available || s.quiet || s.solved) return "No drawing now. " + context(s);
      this.response = "";
      this.publish(point(s, args.action));
      this.flush();
      return context(this.state);
    }
    return "Unknown action. " + context(s);
  }
}
