import { createLesson, equation, type Lesson } from "./lesson";
import { problems, type Problem } from "./shared";

export const approaches = ["unspecified", "mental math", "blocks", "jumps", "pen", "compensation"] as const;
type Approach = (typeof approaches)[number];
export type Prior = { preference: Approach; helped: Approach; independent: number; supported: number; checked: number };
const approach = (value: unknown) => approaches.find((a) => a === value);
const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 8;
export function readPrior(raw: unknown): Prior | undefined {
  if (!raw || typeof raw !== "object") return;
  const { preference, helped, independent, supported, checked } = raw as Record<string, unknown>;
  const p = approach(preference),
    h = approach(helped);
  if (!p || !h || !count(independent) || !count(supported) || !count(checked) || independent + supported + checked > 8)
    return;
  return { preference: p, helped: h, independent, supported, checked };
}
export const bank = (Object.keys(problems) as Problem[]).flatMap((problem) =>
  Array.from({ length: 4 }, (_, i) => createLesson(problem, i)),
);
type Evidence = "seen" | "independent" | "supported" | "checked";
export type Profile = {
  preference: Approach;
  helped: [Approach, Approach];
  results: Partial<Record<string, Evidence>>;
};
export function emptyProfile(): Profile {
  return { preference: "unspecified", helped: ["unspecified", "unspecified"], results: {} };
}
export function readProfile(value: string | null) {
  const profile = emptyProfile();
  if (!value) return profile;
  const raw = JSON.parse(value);
  if (
    !raw ||
    !approach(raw.preference) ||
    !Array.isArray(raw.helped) ||
    raw.helped.length !== 2 ||
    !approach(raw.helped[0]) ||
    !approach(raw.helped[1]) ||
    !raw.results ||
    typeof raw.results !== "object"
  )
    throw Error("Unrecognized profile");
  profile.preference = raw.preference;
  profile.helped = [raw.helped[0], raw.helped[1]];
  for (const s of bank) {
    const result = raw.results[equation(s)];
    if (result === "seen" || result === "checked" || result === "independent" || result === "supported")
      profile.results[equation(s)] = result;
  }
  return profile;
}
export function summary(profile: Profile, add: boolean): Prior {
  const prior = {
    preference: profile.preference,
    helped: profile.helped[Number(add)],
    independent: 0,
    supported: 0,
    checked: 0,
  };
  for (const s of bank) {
    if (s.add !== add) continue;
    const outcome = profile.results[equation(s)];
    if (outcome && outcome !== "seen") prior[outcome]++;
  }
  return prior;
}
export function record(profile: Profile, s: Lesson, fresh: boolean, assisted: boolean, live: boolean) {
  const key = equation(s);
  const previous = profile.results[key];
  if (previous && previous !== "seen") return;
  if (!s.solved) profile.results[key] = "seen";
  else if (s.hints || assisted) profile.results[key] = "supported";
  else if (!live && fresh && s.round && s.attemptCount === 1) profile.results[key] = "independent";
  else profile.results[key] = "checked";
}
export function recommend(profile: Profile, s: Lesson) {
  const unused = bank.filter((q) => q.round && !profile.results[equation(q)] && equation(q) !== equation(s));
  const same = unused.filter((q) => q.add === s.add);
  const independent = summary(profile, s.add).independent;
  if (independent >= 2) return unused.find((q) => q.add !== s.add) ?? same[0];
  return same.find((q) => q.problem === s.problem) ?? same[0] ?? unused[0];
}
