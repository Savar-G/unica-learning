import {
  feelingLabel,
  goalLabel,
  helpLabel,
  LEARNING_GOALS,
  MATH_FEELINGS,
  MATH_HELPS,
  SIGNUP_GOALS,
  type LearningGoal,
  type MathFeeling,
  type MathHelp,
} from "@/lib/learning-style";

export interface ChildGoals {
  goal: LearningGoal;
  feeling?: MathFeeling;
  help?: MathHelp;
}

export const GOAL_COLUMNS = "learning_goal, math_feeling, math_help";
export interface GoalColumns { learning_goal: string | null; math_feeling: string | null; math_help: string | null }

export const GOAL_QUESTIONS = [
  { key: "goal", question: "What is your main goal for {name} in math?", options: SIGNUP_GOALS },
] as const;

const ids = (list: readonly { id: string }[]) => list.map((o) => o.id) as readonly string[];
const pick = <T extends string>(list: readonly { id: string }[], v: unknown): T | null =>
  typeof v === "string" && ids(list).includes(v) ? (v as T) : null;

export function cleanGoals(body: unknown): ChildGoals | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const goal = pick<LearningGoal>(SIGNUP_GOALS, b.goal);
  const feeling = pick<MathFeeling>(MATH_FEELINGS, b.feeling);
  const help = pick<MathHelp>(MATH_HELPS, b.help);
  if (!goal || (b.feeling !== undefined && !feeling) || (b.help !== undefined && !help)) return null;
  return { goal, ...(feeling && { feeling }), ...(help && { help }) };
}

export function goalsFromRow(row: { learning_goal: string | null; math_feeling: string | null; math_help: string | null }) {
  return {
    goal: pick<LearningGoal>(LEARNING_GOALS, row.learning_goal),
    feeling: pick<MathFeeling>(MATH_FEELINGS, row.math_feeling),
    help: pick<MathHelp>(MATH_HELPS, row.math_help),
  };
}

export function goalFacts(row: { learning_goal: string | null; math_feeling: string | null; math_help: string | null }): [string, string][] {
  const g = goalsFromRow(row);
  return [
    ["Main goal", g.goal ? goalLabel(g.goal) : "No answer"],
    ["Feeling about math", g.feeling ? feelingLabel(g.feeling) : "No answer"],
    ["Math help now", g.help ? helpLabel(g.help) : "No answer"],
  ];
}

export function needsGoals(child: Pick<GoalColumns, "learning_goal">, hasTest: boolean): boolean {
  return !hasTest && !pick<LearningGoal>(LEARNING_GOALS, child.learning_goal);
}

export function goalsNext(next: unknown): string {
  if (typeof next !== "string" || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/account";
  return next;
}

export const goalsPath = (next: string, child?: string) =>
  `/account/goals?${child ? `child=${encodeURIComponent(child)}&` : ""}next=${encodeURIComponent(next)}`;
