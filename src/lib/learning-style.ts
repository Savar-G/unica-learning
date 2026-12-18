export const LEARNING_STYLES = [
  { id: "pictures", label: "Pictures and diagrams" },
  { id: "stories", label: "Stories and real-life problems" },
  { id: "worked", label: "Step-by-step worked examples" },
  { id: "hands_on", label: "Hands-on: drawing, counting objects" },
] as const;
export type LearningStyle = (typeof LEARNING_STYLES)[number]["id"];

export const STYLE_MAX = 2;

export const INTEREST_QUESTION = "What is your child interested in?";
export const LEGACY_INTERESTS = [
  { id: "animals", label: "Animals" },
  { id: "sports", label: "Sports" },
  { id: "space", label: "Space" },
  { id: "cooking", label: "Cooking" },
  { id: "games", label: "Games" },
  { id: "music", label: "Music" },
  { id: "art", label: "Art and drawing" },
  { id: "nature", label: "Nature" },
  { id: "vehicles", label: "Cars and trains" },
  { id: "building", label: "Building things" },
] as const;
export const interestPickerOpen = () => process.env.NEXT_PUBLIC_CHILD_INTEREST_PICKER === "on";
export const INTEREST_MAX = 3;
export const INTERESTS = [
  { id: "animals", label: "Animals" },
  { id: "sports", label: "Sports" },
  { id: "games", label: "Video games" },
  { id: "space", label: "Space" },
  { id: "music", label: "Music" },
  { id: "art", label: "Art and crafts" },
  { id: "nature", label: "Nature and outdoors" },
  { id: "building", label: "Building and robots" },
  { id: "cooking", label: "Cooking and baking" },
  { id: "vehicles", label: "Vehicles" },
  { id: "fantasy", label: "Fantasy and magic" },
  { id: "dinosaurs", label: "Dinosaurs" },
  { id: "dance", label: "Dance" },
  { id: "friends", label: "Friends and school" },
  { id: "mystery", label: "Mystery and adventure" },
  { id: "fashion", label: "Fashion" },
] as const;
export type Interest = (typeof INTERESTS)[number]["id"];

export const MATH_FEELINGS = [
  { id: "enjoys", label: "Enjoys it" },
  { id: "okay", label: "It's okay" },
  { id: "finds_hard", label: "Finds it hard" },
  { id: "avoids", label: "Gets upset or avoids it" },
] as const;
export type MathFeeling = (typeof MATH_FEELINGS)[number]["id"];

export const LEARNING_GOALS = [
  { id: "catch_up", label: "Catch up to grade level" },
  { id: "confident", label: "Feel confident at grade level" },
  { id: "next_grade", label: "Get ready for the next grade" },
  { id: "get_ahead", label: "Get ahead with more challenge" },
  { id: "not_sure", label: "Not sure yet" },
  { id: "keep_up", label: "Keep up" },
] as const;
export type LearningGoal = (typeof LEARNING_GOALS)[number]["id"];
export const SIGNUP_GOALS = LEARNING_GOALS.filter((g) => g.id !== "keep_up");

export const MATH_HELPS = [
  { id: "school_only", label: "Only school" },
  { id: "parent", label: "A parent or family member" },
  { id: "tutor", label: "A tutor or learning centre" },
  { id: "app", label: "A math app or website" },
] as const;
export type MathHelp = (typeof MATH_HELPS)[number]["id"];

export const WEEKLY_TIMES = [
  { id: "under_1h", label: "Under 1 hour" },
  { id: "1_to_2h", label: "1 to 2 hours" },
  { id: "2_to_3h", label: "2 to 3 hours" },
  { id: "over_3h", label: "More than 3 hours" },
] as const;
export type WeeklyTime = (typeof WEEKLY_TIMES)[number]["id"];

export const NOTE_MAX = 500;

export interface LearningAnswers {
  styles: LearningStyle[];
  interests: Interest[];
  note: string;
  feeling: MathFeeling | null;
  goal: LearningGoal | null;
  weeklyTime: WeeklyTime | null;
}

export interface LearningRow {
  learning_styles: string[] | null;
  interests: string[] | null;
  learning_note: string | null;
  math_feeling: string | null;
  learning_goal: string | null;
  weekly_time: string | null;
}

export const LEARNING_COLUMNS = "learning_styles, interests, learning_note, math_feeling, learning_goal, weekly_time";
export const LEARNING_ROUTE = "/api/account/learning";
export const learningPath = (childId: string) => `/account/learning/${childId}`;

export const interestPath = (childId: string) => learningPath(childId) + "?interests=1#child-interests";

export interface LearningRequest extends LearningAnswers {
  child: string;
}
export type LearningError = "bad_json" | "signed_out" | "invalid" | "not_found" | "store_failed";
export type LearningResult = { ok: true } | { ok: false; error: LearningError };

const STYLE_IDS: readonly string[] = LEARNING_STYLES.map((s) => s.id);
const INTEREST_IDS: readonly string[] = INTERESTS.map((i) => i.id);
const FEELING_IDS: readonly string[] = MATH_FEELINGS.map((f) => f.id);
const GOAL_IDS: readonly string[] = LEARNING_GOALS.map((g) => g.id);
const TIME_IDS: readonly string[] = WEEKLY_TIMES.map((t) => t.id);

function knownId<T extends string>(value: unknown, known: readonly string[]): T | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" && known.includes(value) ? (value as T) : undefined;
}

function knownIds<T extends string>(value: unknown, known: readonly string[], max: number): T[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > max) return null;
  if (!value.every((v) => typeof v === "string" && known.includes(v))) return null;
  return new Set(value).size === value.length ? (value as T[]) : null;
}

export const parseInterests = (value: unknown) => knownIds<Interest>(value, INTEREST_IDS, INTEREST_MAX);

export function parseLearning(body: unknown): LearningAnswers | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const styles = knownIds<LearningStyle>(b.styles, STYLE_IDS, STYLE_MAX);
  const interests = parseInterests(b.interests);
  if (!styles || !interests) return null;
  if (b.note !== undefined && b.note !== null && typeof b.note !== "string") return null;
  const note = typeof b.note === "string" ? b.note.trim() : "";
  if (note.length > NOTE_MAX) return null;
  const feeling = knownId<MathFeeling>(b.feeling, FEELING_IDS);
  const goal = knownId<LearningGoal>(b.goal, GOAL_IDS);
  const weeklyTime = knownId<WeeklyTime>(b.weeklyTime, TIME_IDS);
  if (feeling === undefined || goal === undefined || weeklyTime === undefined) return null;
  return { styles, interests, note, feeling, goal, weeklyTime };
}

export function toRow(a: LearningAnswers): Omit<LearningRow, "math_feeling" | "learning_goal"> {
  return {
    learning_styles: a.styles.length ? a.styles : null,
    interests: a.interests.length ? a.interests : null,
    learning_note: a.note || null,
    weekly_time: a.weeklyTime,
  };
}

export function cardAnswered(a: LearningAnswers | null): boolean {
  return !!a && (a.styles.length > 0 || a.interests.length > 0 || !!a.note || !!a.weeklyTime);
}

export function fromRow(row: LearningRow): LearningAnswers | null {
  const a: LearningAnswers = {
    styles: (row.learning_styles ?? []).filter((s): s is LearningStyle => STYLE_IDS.includes(s)),
    interests: (row.interests ?? []).filter((i): i is Interest => INTEREST_IDS.includes(i)),
    note: row.learning_note ?? "",
    feeling: knownId<MathFeeling>(row.math_feeling, FEELING_IDS) ?? null,
    goal: knownId<LearningGoal>(row.learning_goal, GOAL_IDS) ?? null,
    weeklyTime: knownId<WeeklyTime>(row.weekly_time, TIME_IDS) ?? null,
  };
  return a.styles.length || a.interests.length || a.note || a.feeling || a.goal || a.weeklyTime ? a : null;
}

export const styleLabel = (id: LearningStyle) => LEARNING_STYLES.find((s) => s.id === id)?.label ?? id;
export const interestLabel = (id: Interest) => INTERESTS.find((i) => i.id === id)?.label ?? id;
export const feelingLabel = (id: MathFeeling) => MATH_FEELINGS.find((f) => f.id === id)?.label ?? id;
export const goalLabel = (id: LearningGoal) => LEARNING_GOALS.find((g) => g.id === id)?.label ?? id;
export const weeklyTimeLabel = (id: WeeklyTime) => WEEKLY_TIMES.find((t) => t.id === id)?.label ?? id;
export const helpLabel = (id: MathHelp) => MATH_HELPS.find((h) => h.id === id)?.label ?? id;

const NO_ANSWER = "No answer";

export function answerFacts(a: LearningAnswers | null): [string, string][] {
  return [
    ["Learns best from", a?.styles.length ? a.styles.map(styleLabel).join("; ") : NO_ANSWER],
    ["Interests", a?.interests.length ? a.interests.map(interestLabel).join(", ") : NO_ANSWER],
    ["Finds hard in math", a?.note || "-"],
    ["Time each week", a?.weeklyTime ? weeklyTimeLabel(a.weeklyTime) : NO_ANSWER],
  ];
}

export interface BookMix {
  shares: Record<LearningStyle, number>;
  settings: Interest[];
  isDefault: boolean;
}

const evenShares = () => Object.fromEntries(STYLE_IDS.map((id) => [id, 100 / STYLE_IDS.length])) as Record<LearningStyle, number>;

export const DEFAULT_MIX: BookMix = { shares: evenShares(), settings: [], isDefault: true };

const LEAN: Record<number, { chosen: number; other: number }> = { 1: { chosen: 55, other: 15 }, 2: { chosen: 40, other: 10 } };

export function bookMix(a: LearningAnswers | null): BookMix {
  const settings = a?.interests ?? [];
  const lean = a ? LEAN[a.styles.length] : undefined;
  if (!a || !lean) return { ...DEFAULT_MIX, settings };
  const shares = Object.fromEntries(STYLE_IDS.map((id) => [id, a.styles.includes(id as LearningStyle) ? lean.chosen : lean.other])) as Record<LearningStyle, number>;
  return { shares, settings, isDefault: false };
}
