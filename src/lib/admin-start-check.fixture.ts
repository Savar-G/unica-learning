import type { PlacementResult, TopicEvidence } from "@/lib/assessment-v2";

type Found = Pick<PlacementResult, "status" | "start"> & { topicStates: TopicEvidence[] };
const asked = (code: string, verdict: boolean | null, answers: boolean[]): TopicEvidence => ({
  levelId: `L${code.split("-")[0]}`, topicId: code, verdict, answers, state: verdict === null ? "checked-in-probe" : verdict ? "passed-test-questions" : "not-passed",
});
const ok = [true, true, true];

export const CHILD_380: Found = { status: "early-sign", start: { levelId: "L4", topicId: "4-1" }, topicStates: [
  ...["2-7", "2-14", "2-17", "2-19"].map((code) => asked(code, true, ok)), asked("2-20", true, [false, false, true, false, true, true, true]),
  ...["3-6", "3-12", "3-17", "3-19"].map((code) => asked(code, true, ok)), asked("3-20", true, [false, false, false, true, true, true]), asked("4-8", true, ok),
] };

export const ORDINARY_EARLY: Found = { status: "early-sign", start: { levelId: "L5", topicId: "5-5" }, topicStates: [
  asked("3-20", true, [false, true, true, true, false, true, true]), asked("4-20", null, [true]), asked("5-4", true, ok),
  asked("5-5", false, [false, false]), asked("5-6", false, [false, false]), asked("5-7", false, [false, false]), asked("5-14", null, [false]),
] };

export const TOP_PASS: Found = { status: "clear", start: null, topicStates: [asked("10-19", true, ok), asked("10-20", true, ok)] };
export const PLACED: Found = { ...ORDINARY_EARLY, status: "placed" };
