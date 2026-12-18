const HOURS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const DIGITS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const TEENS = ["ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty"];

const alt = (words: readonly string[]) => words.join("|");
const TYPED = /(?<![\d.:,])(1[0-2]|0?[1-9]):([0-5]\d)(?![\d:]|\.\d)/g;
const SPOKEN = new RegExp(
  `\\b(${alt(HOURS)})\\s+(?:(o['’]?\\s?clock)|oh\\s+(${alt(DIGITS)})|(${alt(TEENS)})|(${alt(TENS)})(?:[\\s-](${alt(DIGITS)}))?)\\b`,
  "gi",
);

const two = (n: number) => String(n).padStart(2, "0");

function spokenMinutes(clock?: string, oh?: string, teen?: string, tens?: string, digit?: string): number {
  if (clock) return 0;
  if (oh) return DIGITS.indexOf(oh.toLowerCase()) + 1;
  if (teen) return TEENS.indexOf(teen.toLowerCase()) + 10;
  return (TENS.indexOf(tens!.toLowerCase()) + 2) * 10 + (digit ? DIGITS.indexOf(digit.toLowerCase()) + 1 : 0);
}

export function writtenTimes(text: string, mark: string): string {
  return text
    .replace(TYPED, (_, h: string, m: string) => `${Number(h)}${mark}${m}`)
    .replace(SPOKEN, (_, hour: string, clock?: string, oh?: string, teen?: string, tens?: string, digit?: string) =>
      `${HOURS.indexOf(hour.toLowerCase()) + 1}${mark}${two(spokenMinutes(clock, oh, teen, tens, digit))}`);
}
