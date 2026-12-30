import type { Evidence } from "./maya-memory";
import type { Move, Observation } from "./maya-observation";
import { concept } from "./maya-concept";
import type { QuestionPackage } from "./question-package";

const DAY = 86_400_000;
const retentionDays = [7, 30, 90] as const;
export const retentionLabels = ["7 to 29 days", "30 to 89 days", "90 days or later"] as const;
export type Count = { right: number; total: number };
const empty = (): Count => ({ right: 0, total: 0 });
function add(count: Count, right: boolean) {
  count.total++;
  if (right) count.right++;
}

export type ReviewCandidate = NonNullable<Evidence["review"]> & { at: number; days: number };
type Approach = Pick<Observation, "step" | "help"> & { channel: "voice" | "chat"; move: Move };
type Method = Approach & {
  immediate: Count;
  later: Count;
  recent: { at: number; right: boolean; delayed: boolean }[];
};
export type FollowUp = "alone" | "right" | "missed" | "unknown" | "none";
type OnFollowUp = (lesson: Evidence, next: FollowUp, by?: Evidence) => void;
type Lesson = {
  row: Evidence;
  at: number;
  format: string;
  method?: Method;
  checked: boolean;
  confirmed: boolean;
  vote?: Method["recent"][number];
  transfer: boolean;
  intervals: Set<number>;
};
export function learningKey(pkg: QuestionPackage) {
  const c = concept(pkg);
  return c && JSON.stringify([c.signature, pkg.skill.standard, [...pkg.skill.skills].sort(), pkg.difficulty]);
}
function approach(row: Evidence) {
  if (row.channel === "scan" || row.result === "revealed") return;
  const moves = row.turns.filter(t => t.move !== null);
  const last = moves.at(-1);
  if (!last?.move || moves.some(t => t.move !== last.move || t.step !== last.step || t.help !== last.help)) return;
  return { channel: row.channel, move: last.move, step: last.step, help: last.help, result: last.result };
}

function measureGroup(key: string, rows: Evidence[], onFollowUp?: OnFollowUp, seen?: (row: Evidence) => boolean) {
  const last = rows[rows.length - 1];
  const firstTry = empty(), independent = empty(), followUp = empty(), transfer = empty();
  const retention = retentionDays.map(empty);
  const methods: Method[] = [];
  const trajectory: { at: number; right: boolean }[] = [];
  const items = new Set<string>(), calculations = new Set<string>();
  let lessons = 0, help = 0, reveals = 0, missing = 0, repeats = 0, unknown = 0;
  let lesson: Lesson | undefined;
  let review: ReviewCandidate | null = null;
  let lastQuestion: string | undefined;
  for (const row of rows) {
    const context = row.review;
    const calculation = JSON.stringify(row.pkg.operation);
    const fresh = !items.has(row.item) && !calculations.has(calculation) && !seen?.(row);
    items.add(row.item);
    calculations.add(calculation);
    const format = row.pkg.item?.format ?? "write-number";
    const first = row.turns[0];
    const checked = row.channel !== "scan" && first?.turn === 1 && first.help === "independent" &&
      first.check !== "unknown" && first.step === "result";
    const assisted = row.result === "assisted" || row.result === "revealed";
    const right = row.result === "independent" && !row.turns.some(t => t.check === "wrong" || t.help !== "independent" || t.result === "more");
    const known = row.result !== "unknown";
    if (fresh && !known) unknown++;
    if (fresh && checked) add(firstTry, first.check === "right");
    if (fresh && known) {
      add(independent, right);
      trajectory.push({ at: row.at, right });
      if (assisted) help++;
      if (row.result === "revealed") reveals++;
      const question = row.turns.find(t => t.intent && t.intent !== "repeat" && t.intent !== "check");
      if (question) {
        const name = [question.step, question.intent].join("/");
        if (lastQuestion === name) repeats++;
        lastQuestion = name;
      }
    }
    if (fresh && lesson && row.at > lesson.at) {
      if (known && !lesson.confirmed) {
        lesson.confirmed = true;
        missing--;
      }
      const days = (row.at - lesson.at) / DAY;
      const i = retentionDays.findLastIndex(d => days >= d);
      if (!lesson.checked) {
        lesson.checked = true;
        onFollowUp?.(lesson.row, !known ? "unknown" : !right ? "missed" : checked && first.check === "right" ? "alone" : "right", row);
        if (known) {
          add(followUp, right);
          if (lesson.method) {
            add(lesson.method.later, right);
            lesson.vote = { at: row.at, right, delayed: false };
            lesson.method.recent.push(lesson.vote);
          }
        }
      }
      if (i >= 0 && !lesson.intervals.has(i)) {
        lesson.intervals.add(i);
        if (known) {
          add(retention[i], right);
          if (lesson.method) {
            if (lesson.vote) Object.assign(lesson.vote, { at: row.at, right, delayed: true });
            else {
              lesson.vote = { at: row.at, right, delayed: true };
              lesson.method.recent.push(lesson.vote);
            }
          }
        }
      }
      if (known && format !== lesson.format && !lesson.transfer) {
        lesson.transfer = true;
        add(transfer, right);
      }
    }
    if (assisted || row.turns.some(t => t.move)) {
      lessons++;
      missing++;
      const tried = approach(row);
      let method: Method | undefined;
      if (tried && fresh) {
        const { result, ...match } = tried;
        method = methods.find(m => m.move === match.move && m.step === match.step && m.help === match.help && m.channel === match.channel);
        if (!method) {
          method = { ...match, immediate: empty(), later: empty(), recent: [] };
          methods.push(method);
        }
        if (result !== "unknown") add(method.immediate, result === "progress");
      }
      onFollowUp?.(row, "none");
      lesson = { row, at: row.at, method, checked: false, confirmed: false, transfer: false, format, intervals: new Set() };
      review = context ? { ...context, at: row.at + 7 * DAY, days: 7 } : null;
    } else if (fresh && known && context) {
      if (!right) {
        review = { ...context, at: row.at + 2 * DAY, days: 2 };
      } else if (review && row.at >= review.at) {
        const origin: number = lesson?.at ?? review.at - review.days * DAY;
        const days = retentionDays.find(d => origin + d * DAY > row.at);
        review = days ? { ...context, at: origin + days * DAY, days } : null;
      }
    }
  }
  const results = methods.map(method => {
    const retained = empty();
    for (const vote of method.recent) if (vote.delayed) add(retained, vote.right);
    return { ...method, retained, recent: method.recent.slice(-3) };
  });
  return { key, title: concept(last.pkg)!.title, difficulty: last.pkg.difficulty, standard: last.pkg.skill.standard,
    lastAt: last.at, lessons, missing, unknown, independent, firstTry, followUp,
    retention, transfer, methods: results, trajectory, help, reveals, repeats, review };
}

export type SkillOutcomes = ReturnType<typeof measureGroup>;

export function measureLearning(rows: Evidence[], now: number, onFollowUp?: OnFollowUp, seen?: (row: Evidence) => boolean): SkillOutcomes[] {
  const groups = new Map<string, Evidence[]>();
  const current = [...new Map(rows.map(r => [r.id, r])).values()].filter(r => Number.isFinite(r.at) && r.at <= now);
  current.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  for (const row of current) {
    const key = learningKey(row.pkg);
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return [...groups].map(([key, group]) => measureGroup(key, group, onFollowUp, seen)).sort((a, b) => b.lastAt - a.lastAt);
}

export function reviewCandidates(groups: SkillOutcomes[], now: number) {
  const due = groups.flatMap(g => g.review && g.review.at <= now ? [g.review] : []).sort((a, b) => a.at - b.at);
  const id = (r: ReviewCandidate) => "sheet" in r ? [r.snapshot, r.sheet] : [r.curriculum.key, r.curriculum.version, r.skill, r.step];
  const distinct = new Map<string, ReviewCandidate>();
  for (const r of due) {
    const key = JSON.stringify(id(r));
    if (!distinct.has(key)) distinct.set(key, r);
  }
  return [...distinct.values()];
}

export function methodEvidence(method: Method) {
  const recent = method.recent.slice(-3);
  const wins = recent.filter(r => r.right);
  return { promote: recent.length >= 3 && wins.length >= 2, avoid: recent.length - wins.length >= 2, lastWin: wins.at(-1)?.at ?? 0 };
}
