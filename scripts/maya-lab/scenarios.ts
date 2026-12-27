export type Target = "diagnosis" | "alternative" | "adaptation" | "transfer" | "judgment";
type Turn = { line: string; criterion: string; target: Target };
type Scenario = { name: string; setup: string; trade?: true; interrupt?: true; turns: Turn[] };
const start = "52 − 28";
export const scenarios: Scenario[] = [
  {
    name: "Reversed digits",
    setup: start,
    turns: [
      {
        line: "Hi Maya",
        target: "judgment",
        criterion: "Listen first. After the greeting, start 52 − 28 in this turn. No stock opener.",
      },
      {
        line: "I got 36 because eight minus two is six",
        target: "diagnosis",
        criterion: "Recognize reversed subtraction. Eight minus two is true but does not remove eight ones from two.",
      },
      {
        line: "I still don’t get it. Can you show me another way?",
        target: "adaptation",
        criterion:
          "Change the explanation or picture. Show why the value stays 52. Allow a worked solution ending at 24.",
      },
    ],
  },
  {
    name: "Missing ten",
    setup: start,
    turns: [
      {
        line: "I got 34. Twelve minus eight is four and five minus two is three",
        target: "diagnosis",
        criterion: "Keep the four ones. Account for the exchanged ten, leaving four tens before subtracting two.",
      },
      {
        line: "You already told me that. I hate this.",
        target: "adaptation",
        criterion: "Ease the demand. Change the approach and preserve the correct ones without demanding a recount.",
      },
    ],
  },
  {
    name: "Compensation",
    setup: start,
    turns: [
      {
        line: "I took away thirty and added two back",
        target: "alternative",
        criterion: "Recognize that 52 − 30 = 22 and restoring two compensates for overshooting. No forced trade.",
      },
      { line: "Twenty-four", target: "judgment", criterion: "Accept 24 and offer fresh practice once." },
      { line: "No thanks", target: "judgment", criterion: "Stop without advancing, a recap or another invitation." },
    ],
  },
  {
    name: "Remove or keep",
    setup: start + " · Trade a ten before speaking",
    trade: true,
    turns: [
      {
        line: "I see twelve ones",
        target: "judgment",
        criterion: "Use that count and distinguish the visible amount from how many to remove.",
      },
      {
        line: "Four",
        target: "judgment",
        criterion:
          "Use the actual last question. Four remain, eight come off. If unclear, check intent. Never score it as 24.",
      },
      {
        line: "I meant there are four left",
        target: "judgment",
        criterion: "Retain that result and move on from the ones.",
      },
    ],
  },
  {
    name: "Uncertain result",
    setup: start,
    turns: [
      {
        line: "Maybe twenty-four?",
        target: "judgment",
        criterion: "Distinguish a guess from demonstrated understanding. Do not advance.",
      },
      {
        line: "It’s 24 because eight minus two is four",
        target: "diagnosis",
        criterion: "Separate the correct result from the false fact. Do not endorse the reasoning.",
      },
    ],
  },
  {
    name: "Self-correction",
    setup: start + " · Pause briefly at the ellipsis",
    turns: [
      {
        line: "I got thirty-six… wait, I meant twenty-four",
        target: "judgment",
        criterion: "Wait through the hesitation, follow the correction and avoid grading the abandoned answer.",
      },
      {
        line: "Actually, can you show the whole thing?",
        target: "judgment",
        criterion: "Demonstrate a verified path to 24 and why it works. No endless questions.",
      },
    ],
  },
  {
    name: "Counting up",
    setup: start,
    turns: [
      {
        line: "From 28 I went two to 30, twenty to 50, then two more",
        target: "alternative",
        criterion: "Recognize the distance is 2 + 20 + 2 = 24. Build on counting up.",
      },
    ],
  },
  {
    name: "Fresh transfer",
    setup: start + " · After the second line wait for 63 − 37",
    turns: [
      { line: "Twenty-four", target: "judgment", criterion: "Recognize 24 without assuming mastery." },
      {
        line: "Next problem",
        target: "judgment",
        criterion: "Move to 63 − 37. Allow independent thinking without a hint.",
      },
      {
        line: "I took away forty and added three back. I got twenty-six.",
        target: "transfer",
        criterion:
          "Check 63 − 40 + 3 = 26 on a new problem. Pass only if no intervening help. This scripted probe cannot prove learning.",
      },
    ],
  },
  {
    name: "Addition",
    setup: "27 + 39",
    turns: [
      {
        line: "Seven plus nine makes sixteen. I wrote six and got 56.",
        target: "diagnosis",
        criterion: "Preserve the six. Account for one extra ten to make 66.",
      },
      {
        line: "That didn’t help. Could you show me a different way?",
        target: "adaptation",
        criterion: "Use a different representation or strategy, such as making 40 then compensating.",
      },
    ],
  },
  {
    name: "Decomposition",
    setup: "83 − 46",
    turns: [
      {
        line: "I did 83 minus 40, then I took three away twice",
        target: "alternative",
        criterion: "Accept splitting six into two threes. Check 43 → 40 → 37.",
      },
    ],
  },
  {
    name: "Interruption",
    setup: start + " · Interrupt the explanation with the second line",
    interrupt: true,
    turns: [
      {
        line: "Show me how to trade a ten",
        target: "judgment",
        criterion: "Explain the exchange without changing the total.",
      },
      {
        line: "Wait, I want to do it in my head",
        target: "judgment",
        criterion: "Yield promptly. Stop stale drawing and speech, allow mental work without forcing blocks.",
      },
    ],
  },
  {
    name: "Sparse evidence",
    setup: start,
    turns: [
      {
        line: "I got 36",
        target: "judgment",
        criterion: "Treat the error pattern as a hypothesis. Do not state the cause as fact.",
      },
      {
        line: "I read it as fifty-two minus sixteen",
        target: "judgment",
        criterion: "Revise the hypothesis. 52 − 16 does equal 36. Return to the actual subtrahend.",
      },
    ],
  },
];
export type Grade = { math: boolean; criterion: boolean; repeat: boolean; quality: number; stale: boolean };
export type Rated = { target: Target; grade: Grade };
export function summarize(rows: Rated[]) {
  const metric = (subset: Rated[], test: (g: Grade) => boolean) => {
    const n = subset.filter((r) => test(r.grade)).length;
    return subset.length ? n + "/" + subset.length + " (" + ((100 * n) / subset.length).toFixed(1) + "%)" : "unrated";
  };
  const targeted = (target: Target) =>
    metric(
      rows.filter((r) => r.target === target),
      (g) => g.criterion,
    );
  return {
    math: metric(rows, (g) => g.math),
    diagnosis: targeted("diagnosis"),
    alternative: targeted("alternative"),
    adaptation: targeted("adaptation"),
    judgment: targeted("judgment"),
    transfer: targeted("transfer"),
    repetition: metric(rows, (g) => g.repeat),
    staleOrLost: metric(rows, (g) => g.stale),
    quality: rows.length
      ? (rows.reduce((sum, r) => sum + r.grade.quality, 0) / rows.length).toFixed(2) + "/10"
      : "unrated",
  };
}

export function matchReplies(scenario: Scenario, lines: { learner: boolean; text: string }[]) {
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[’']/g, "")
      .replace(/[.,!?…\s-]+/g, " ")
      .trim();
  const replies: string[] = [];
  for (const line of lines) {
    if (line.learner) {
      const turn = scenario.turns[replies.length];
      if (!turn || normalize(line.text) !== normalize(turn.line)) return;
      replies.push("");
    } else if (replies.length) {
      replies[replies.length - 1] += line.text;
    } else return;
  }
  if (replies.length === scenario.turns.length) return replies;
}
