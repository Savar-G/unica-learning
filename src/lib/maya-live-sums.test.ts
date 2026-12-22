import { describe, expect, it } from "vitest";
import { liveMathReviewer, type LiveCheck } from "@/lib/maya-live-math";
import { falseSum } from "@/lib/maya-live-sums";

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const word = (n: number) => (n < 20 ? WORDS[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${WORDS[n % 10]}` : ""}`);

describe("sums Maya says out loud", () => {
  it.each([
    ["Lovely, 20 and 30 is 60.", "20 plus 30 is 50."], ["Fifty and sixteen is seventy-six.", "50 plus 16 is 66."], ["Seven plus nine is fifteen, so carry the ten.", "7 plus 9 is 16."], ["Absolutely, 5 tens and 6 ones is 66.", "5 tens plus 6 ones is 56."],
    ["2 tens and 3 tens is 6 tens.", "2 tens plus 3 tens is 5 tens."], ["So 1 and 2 and 3 makes 7!", "1 plus 2 plus 3 is 6."], ["52 minus 28 is 34.", "52 minus 28 is 24."], ["Six times seven equals 48.", "6 times 7 is 42."], ["9 take away 5 gives you 3.", "9 minus 5 is 4."], ["1,200 plus 300 is 1,600.", "1200 plus 300 is 1500."],
  ])("finds the false sum in: %s", (line, truth) => expect(falseSum(line)).toBe(truth));

  it.each([
    "Lovely, 20 and 30 is 50.", "2 tens and 3 tens is 5 tens, plus the carried one makes 6 tens.", "So 1 and 2 and 3 is 6.", "Seven ones plus nine ones is one ten and six ones.", "7 and 9 is 1 ten and 6 ones.", "2 tens and 3 tens is 50.", "20 and 30 is 5 tens.", "7 plus 9 is 10 plus 6.",
    "You said 7 plus 9 is 15.", "Is 7 plus 9 is 15?", "7 plus 9 isn't 15.", "If 7 plus 9 is 15, what's next?", "The number between 20 and 30 is 25.", "7 plus 9 is 6 more than 10.", "7 and 9 is 6 in the ones place.", "10 and 7 plus 9 is 26.", "5 times 7 plus 9 is 44.", "A hundred and 5 and 6 is 111.", "27 plus 39 is 6 tens and 6 ones.", "0.5 plus 0.25 is 0.75.",
    "3 fourths and 1 fourth is 1.", "The sum of 5 tens and 6 ones is 56.", "60 minus 4 is 56.", "Twenty -four plus sixteen is forty.", "2 and 3 is 5, 6 with the carried one.",
  ])("leaves the rest to the checker: %s", (line) => expect(falseSum(line)).toBeNull());

  it("never calls a true sum false, in digits or words", () => {
    for (let a = 1; a < 100; a += 3) for (let b = 1; b < 100; b += 2) {
      for (const say of [String, word]) {
        if (a + b < 100) for (const sign of ["and", "plus"]) expect(falseSum(`Right, ${say(a)} ${sign} ${say(b)} is ${say(a + b)}.`)).toBeNull();
        if (a > b) expect(falseSum(`Yes, ${say(a)} minus ${say(b)} makes ${say(a - b)}.`)).toBeNull();
        if (a + b + 1 < 100) expect(falseSum(`${say(a)} plus ${say(b)} is ${say(a + b + 1)}.`)).toBe(`${a} plus ${b} is ${a + b}.`);
      }
    }
  });

  it("answers a false sum without asking the model", async () => {
    const reviewer = liveMathReviewer({ model: "m", json: async () => { throw new Error("asked"); } } as never);
    await expect(reviewer.review({ sentence: "20 and 30 is 60." } as LiveCheck, new AbortController().signal)).resolves.toEqual({ verdict: "false", reason: "20 plus 30 is 50." });
  });
});
