const ONES = "one|two|three|four|five|six|seven|eight|nine";
const TENS = "twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety";
const COUNT = `\\d+|(?:${TENS})(?:[- ](?:${ONES}))?|${ONES}|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen`;

const MANY = new Map([
  ["twos", "two"], ["threes", "three"], ["fours", "four"], ["fives", "five"], ["sixes", "six"], ["sevens", "seven"], ["eights", "eight"], ["nines", "nine"],
  ["elevens", "eleven"], ["twelves", "twelve"],
]);

const FACT = new RegExp(
  `\\b(${COUNT}) (${[...MANY.keys()].join("|")}|\\d+['’]?s)(?= (?:is|are|makes?|equals?|gives?)\\b| ?=|,? (?:that's|that’s|it's|it’s)|[.,?!]|$)`,
  "gi",
);

export const timesSaid = (text: string): string =>
  text.replace(FACT, (_, count: string, many: string) => `${count} times ${MANY.get(many.toLowerCase()) ?? many.replace(/['’]?s$/i, "")}`);
