import { describe, expect, it, vi } from "vitest";
import { LIVE_MATH_SYSTEM, liveMathReviewer, type LiveCheck } from "@/lib/maya-live-math";
import { standsAlone, sumsIn } from "@/lib/maya-live-sums";

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const word = (n: number) => (n < 20 ? WORDS[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${WORDS[n % 10]}` : ""}`);

describe("sums Maya says out loud", () => {
  it.each([
    ["Lovely, 20 and 30 is 60.", ["20 plus 30 is 50"]], ["Fifty and sixteen is seventy-six.", ["50 plus 16 is 66"]], ["Absolutely, 5 tens and 6 ones is 66.", ["5 tens plus 6 ones is 56"]], ["2 tens and 3 tens is 6 tens.", ["2 tens plus 3 tens is 5 tens"]],
    ["So 1 and 2 and 3 makes 7!", ["1 plus 2 plus 3 is 6"]], ["52 minus 28 is 34.", ["52 minus 28 is 24"]], ["Six times seven equals 48.", ["6 times 7 is 42"]], ["9 take away 5 gives you 3.", ["9 minus 5 is 4"]], ["1,200 plus 300 is 1,600.", ["1200 plus 300 is 1500"]], ["0.5 plus 0.25 is 0.75.", ["0.5 plus 0.25 is 0.75"]],
    ["You're saying 7 plus 9 is 15.", ["7 plus 9 is 16"]], ["8 plus 5 is 13, and 10 plus 10 is 20.", ["8 plus 5 is 13", "10 plus 10 is 20"]],
    ...["Now, one carried plus two plus three is six tens, so write six there.", "The one we carried plus 2 plus 3 is 6.", "2 plus 3 plus the carried one is 6.", "With the extra ten, 20 plus 30 is 60.", "Two plus three and the one we carried makes six.", "2 tens plus 3 tens, plus another ten, is 6 tens.", "20 plus 30 with the carried ten is 60.", "Two plus three, and one makes six.", "With one from the ones, two plus three is six tens.", "One plus two, then plus three gives six.", "Seven plus nine is sixteen and two plus three is five.", "Two times three and four times five are six and twenty.", "One hundred twenty plus thirty is one hundred fifty.", "Two point five plus three is five point five.", "Six divided by two plus three is six.", "Negative two plus five is three.", "1/2 plus 1/2 is 1.", "Two plus 3/4 is two and three quarters.", "-2 plus 5 is 3.", "The difference between 52 and 28 is 24.", "The product of 3 and 4 is 12.", "7 plus 9 is 16 and 1 more is 17.", "2 + 3 is 5/1.",
      "Seven plus nine is sixteen, so one, two and three make six tens.", "Seven plus nine is sixteen, then twenty, thirty and ten make sixty.", "Eight plus five is thirteen, and one, one and one make three.", "Seven and nine are two apart.", "Seven and nine are two odd numbers.", "How far apart seven and nine is two.", "Don't forget the extra. 2 plus 3 is 6.", "Don't forget the carry, 2 plus 3 is 6.", "2 plus 3 is 6 with the carry.", "Both seven and nine are one digit.",
    ].map((x): [string, string[]] => [x, []]),
    ["8 plus 5 is 13, and then 10 plus 10 is 20.", ["8 plus 5 is 13", "10 plus 10 is 20"]], ["Nice, one plus two plus three is six.", ["1 plus 2 plus 3 is 6"]], ["5 times 7 plus 9 is 44.", []], ["7 and 9 and 1 ten.", []], ["What's your first idea?", []], ["Twenty, thirty and ten make sixty.", []], ["That is 13, 10 plus 10 is 20.", []], ["Yes, you're right, 27 plus 39 is 66!", ["27 plus 39 is 66"]], ["Nice work! So 7 plus 9 makes 16.", ["7 plus 9 is 16"]],
  ])("works out the numbers in: %s", (line, sums) => expect(sumsIn(line)).toEqual(sums));

  it.each(["Seven plus nine is fifteen.", "So 7 plus 9 is 15.", "Now add the tens, 20 plus 30 is 60.", "First, 7 and 9 makes 15."])("knows a plain sum, wrong whatever the child said: %s", (line) => expect(standsAlone(line)).toBe(true));
  it.each(["Spot on, 60 and 6.", "Nice, 60 plus 6.", "Absolutely, 6 tens and 6 ones.", "That's right, 7 plus 9 is 16.", "You said 7 plus 9 is 15.", "Yes, exactly!", "It's 66.", "7 plus 9 is 16, I love that.", "What is 7 plus 9?"])("knows a line that can answer the child: %s", (line) => expect(standsAlone(line)).toBe(false));

  it("only ever says true sums, in digits or words", () => {
    for (let a = 1; a < 100; a += 3) for (let b = 1; b < 100; b += 2) {
      for (const say of [String, word]) for (const [sign, name, total] of [["and", "plus", a + b], ["plus", "plus", a + b], ["minus", "minus", a - b], ["times", "times", a * b]] as const) {
        expect(sumsIn(`Right, ${say(a)} ${sign} ${say(b)} is 7.`)).toEqual([`${a} ${name} ${b} is ${total}`]);
      }
    }
  });

  it("hands the sums to the checker, which decides what Maya meant", async () => {
    const json = vi.fn(async (_request: { content: { text: string }[] }) => ({ verdict: "true", reason: "all true", corrects: [] }));
    const reviewer = liveMathReviewer({ model: "m", json } as never);
    for (const sentence of ["You're saying 7 plus 9 is 15.", "Let's look at the ones."]) await expect(reviewer.review({ sentence, talk: [] as string[] } as LiveCheck, new AbortController().signal)).resolves.toMatchObject({ verdict: "true" });
    expect(json.mock.calls.map(([x]) => JSON.parse(x.content[0].text).sums)).toEqual([["7 plus 9 is 16"], undefined]);
    expect(LIVE_MATH_SYSTEM).toContain('"sums"');
  });
});
