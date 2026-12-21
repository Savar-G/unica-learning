export const backends = {
  baseline: { label: "GPT-5.6 Luna", model: "gpt-5.6-luna", detail: "Original B" },
  astra: { label: "GPT-6.3 Astra", model: "gpt-6.3-astra", detail: "Complex reasoning" },
  sol: { label: "GPT-6.2 Sol", model: "gpt-6.2-sol", detail: "Balanced reasoning" },
  terra: { label: "GPT-6.1 Terra", model: "gpt-6.1-terra", detail: "Clear explanations" },
  luna: { label: "GPT-6 Luna", model: "gpt-6-luna", detail: "Fast replies" },
} as const;
export type Backend = keyof typeof backends;
export const voices = {
  a: {
    label: "Current teaching",
    model: "GPT-6 Luna",
    voice: "Cartesia Sonic 3.6",
    detail: "Maya’s checked lesson with the updated prompt.",
  },
  b: {
    label: "Full duplex",
    model: "GPT-Live 1.1",
    voice: "Marin",
    detail: "Listen and talk at the same time. Try interrupting.",
  },
  c: {
    label: "Adaptive coaching",
    model: "GPT-6.3 Astra",
    voice: "Inworld Sarah",
    detail: "More freedom to follow your reasoning and change approach.",
  },
} as const;
export const trials = { ...voices, ...backends };
export type Trial = keyof typeof trials;
export const isBackend = (trial: Trial): trial is Backend => Object.hasOwn(backends, trial);
export const limit = 180;
export const problems = {
  "subtract-52-28": {
    label: "52 − 28",
    tip: "I got 36 because eight minus two is six.",
    math: "52 is five tens and two ones. Trading one ten gives four tens and twelve ones. 12 minus 8 is 4 and 4 tens minus 2 tens leaves 2 tens. The answer is 24. Watch for reversing the ones.",
  },
  "add-27-39": {
    label: "27 + 39",
    tip: "I got 56. Where did the extra ten go?",
    math: "7 plus 9 is 16. Exchange ten ones for one ten. Two tens plus three tens plus the carried ten gives six tens. The answer is 66.",
  },
  "subtract-83-46": {
    label: "83 − 46",
    tip: "I borrowed a ten and got 47. Is that right?",
    math: "83 is eight tens and three ones. After the trade there are seven tens and thirteen ones. 13 minus 6 is 7. Seven tens minus four tens is three tens. The answer is 37.",
  },
} as const;
export type Problem = keyof typeof problems;
export type Notice = {
  type:
    | "board"
    | "ack"
    | "visual"
    | "hearing"
    | "timing"
    | "reasoning"
    | "reasoned"
    | "reasoningFailed"
    | "status"
    | "error"
    | "you"
    | "maya"
    | "partial"
    | "delta"
    | "clear"
    | "ready"
    | "finished"
    | "warning";
  text: string;
};
export function selection(raw: unknown): { trial: Trial; problem: Problem } | null {
  if (!raw || typeof raw !== "object" || !("trial" in raw) || !("problem" in raw)) return null;
  const { trial, problem } = raw;
  return typeof trial === "string" &&
    Object.hasOwn(trials, trial) &&
    typeof problem === "string" &&
    Object.hasOwn(problems, problem)
    ? { trial: trial as Trial, problem: problem as Problem }
    : null;
}
