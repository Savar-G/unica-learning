import { describe, expect, it } from "vitest";
import { changesAnswer, endClaim, givesOther } from "./maya-live-answer";

const KNOWN = new Set([27, 39, 16, 6, 66]);
const add = (line: string, step = false) => changesAnswer(line, "27 + 39 = ?", 66, { known: KNOWN, step });
const changed = ["My answer is 56. Seven plus nine is sixteen.", "It's 56, I carried the 1.", "I got 56, 7 plus 9 is 16.", "I get 56, that's 50 and 6.", "That's 56, 50 and 6.", "The answer is 56, I added 7 and 9 and got 16.", "I got 76 because I carried the 1.", "It equals 56, 7 plus 9 is 16.", "7 plus 9 is 16 so it's 56.", "7 plus 9 is 16, 20 plus 30 is 40, 56.",
  ...[50, 16, 57, 60, 39, 27, 69, 67].map((n) => `My final answer is ${n}, I carried the one.`), "The answer's 50, I carried the one.", "I think the answer is 50 because I carried the one.", "My whole answer is 60. I added the tens.", "27 plus 39 is 56.", "27 and 39 makes 56, I forgot to carry.", "50 plus 16 is 56.", "40 plus 26 is 65.", "I added 50 and 16 and got 56.", "I got 56 when I added 27 and 39.", "It's 56 because 7 and 9 is 16.", "56, I forgot to carry the one.", "56.", "It's 57.", "I got 57 because I carried the one.", "So it's 56 now.", "My answer is 50, not 66.", "My answer is 50 instead of 66.", "Fifty six. I counted it.", "I think it's fifty-six, I counted up.",
  "I changed my answer to 56.", "I want to change my answer to 56.", "I'm changing my answer from 66 to 56.", "56 is my final answer.", "Fifty-six is the answer.", "My final answer is 56 for this one.", "I'm going with 56.", "I'll go with 57.", "I'm sticking with 50.", "Make that 56.", "I got 56 instead.", "I got 57 instead.",
  "The answer is 57 for the whole thing.", "The answer is 57 for this question.", "My final answer is 56, I used to think it was 66.", "My answer is 56 instead of sixty six.", "I'm going with 56 instead of 66.", "It should be 56.", "It comes to 56.", "I'd say 56.", "I'll put down 56.", "Change it to 56.", "No, 16.", "Or 16.", "Or is it 56?", "Actually fifty-six.", "Wait, it's 50.", "Not 66, 56.", "Is it 56 or 66?", "66 or 56.", "I meant 57."];
const other = (line: string) => givesOther(line, "27 + 39 = ?", 66, { known: KNOWN, step: false });
const alsoChanged = ["It's definitely 56.", "It's definitely 56 I think.", "I got 56 this time.", "I counted again and got 56.", "I checked and it's really 56.", "It's 56, not 66.", "Not 66.", "It's not 66.", "I changed my first answer to 56.", "56 altogether.", "So that'd be 56.", "Now I have 56.", "I did it again and I'm getting 56.", "I said 56.", "Hmm, 56 now.", "The real answer is 56.",
  "It's 56 instead of 66.", "I want 56 instead of 66.", "They make 56.", "It adds up to 56.", "56 rather than 66.", "The whole thing is 50.", "The whole thing's 50.", "The whole sum is 57.", "The total is 50.", "The total should be 16.", "It's 50 altogether.", "In all it's 50.", "Altogether I got 57.", "50 in total.", "It's 50 plus 6.",
  "I got 56 instead of 66.", "I got 56 rather than 66.", "I'm changing it to 56 instead of 66.", "I wrote 56 instead of 66.", "So 50 instead of 66.", "I got 50 for the whole thing.", "I got 50 for the whole sum, not just the tens.", "It all adds up to 50.", "They all make 50.", "It all comes to 16.", "Everything all together is 50.", "I got 50 for all of it.", "All of it together is 50.", "In total I got 50.", "I got 50 in total."];
const alsoKept = ["It's 66, not 56.", "For the ones, the answer is 16.", "In the tens, I got 50.", "I have 56 cards at home.", "I'm on page 56.", "I'm 10 years old.", "My brother is 12.", "It's 4:15 now.", "I added 20 and got to 47.", "I went from 39 to 59 and then 7 more.", "I thought 56 at first.", "At first I said 56.", "You said 56.", "We did 45 minutes of math.",
  "40 plus 26.", "I did 40 plus 26.", "It's the same as 40 plus 26.", "40 and 26.", "Because 70 minus 4.", "It's 66 instead of 56.", "I used 40 instead of 39.", "At first I said 56 instead of 66.", "I wrote 56 instead of 66 at first.", "7 and 9 is 16 altogether.", "The whole thing is 66.", "The total is 66.", "It's 66 altogether.", "The ones are 16 in all.", "I first had 56 instead of 66.", "It's 20 plus 30.", "They make 16.",
  "First I got 16 altogether, then I carried the one.", "I got 50 in total and then I added 16.", "First it was 16 in all.", "The ones all add up to 16.", "The tens all make 50.", "16 in total, then plus 50.", "7 and 9 all together makes 16.", "I got 50 for all the tens.", "I got 66 for the whole thing.", "It all adds up to 66.", "At first I got 56 instead of 66."];
const kept = ["30 plus 39 is 69, take away 3 is 66.", "7 and 9 is 16 and 20 and 30 is 50.", "I took 1 off 27 and added it to 39.", "I got 16 and then 50.", "I added 7 and 9 and that's 16, and 20 and 30 is 50, so 66.", "I did 27 plus 40 is 67, minus 1 is 66.",
  "I added 7 and 9 and got 15.", "I got 15 for 7 plus 9.", "I got 15 when I added 7 and 9.", "I counted 40, 41, 42.", "7 plus 9 is 15, carry the one.", "I got 16, 20 and 30 is 50.", "I took 1 from 27 and that makes 26, and 40.", "The answer to seven plus nine is sixteen.", "I got 57 because I added 27 and 30.", "I rounded 39 to 40.", "I carried the one.", "I got 16 from the ones.", "I got 16 for the ones and 50 for the tens.", "It's 5 tens and 16.", "I used 5 fingers.", "I got sixty-six because seven and nine is fifteen.", "66", "I got 57, that's 50 and 7.",
  "I thought the answer is 56 but it's 66.", "I thought it was 56 at first and then I got 66.", "56 is the wrong answer, it's 66.", "I changed 39 to 40.", "I changed the 39 to 40 and took one off.", "I went with 40 because it's close to 39.", "I made it 40.", "The answer is 16 for the ones.", "The answer is 50 for the tens.", "The answer is 57 when you add 30.", "I put 6 in the ones.", "I put 16 down.", "It should be 50 for the tens.", "I'm going with 66.", "I changed my answer to 66.", "66 is my final answer.", "I did 39 and 27.", "That comes to 16."];

describe("a line after the right answer", () => {
  it("is a new answer in any words, when the number could be a whole answer", () => expect(alsoChanged.filter((x) => !other(x))).toEqual([]));
  it("is not a new answer when the number is a step, a denied number or about something else", () => expect(alsoKept.filter((x) => other(x))).toEqual([]));
  it("is a new answer when it gives another number as the answer", () => expect(changed.filter((x) => !add(x))).toEqual([]));
  it("is an explanation when the other numbers are steps, right or wrong", () => expect(kept.filter((x) => add(x))).toEqual([]));
  it("answers the step Maya asked for, not the whole question", () => {
    expect(["16", "I got 16.", "It's 16.", "It's fifty."].filter((x) => add(x, true))).toEqual([]);
    expect(["56", "It's 56."].filter((x) => !add(x, true))).toEqual([]);
  });
  it("is read the same way for a take-away, a times and a sharing question", () => {
    const read = (question: string, answer: number, known: number[]) => (line: string) => changesAnswer(line, question, answer, { known: new Set(known), step: false });
    const take = read("52 - 28 = ?", 24, [52, 28, 24]), times = read("6 × 7 = ?", 42, [6, 7, 42]), share = read("42 ÷ 7 = ?", 6, [42, 7, 6]);
    expect(["It's 34, I took the ones.", "52 minus 28 is 34.", "I took 28 from 52 and got 34.", "My answer is 30, I took away 20."].filter((x) => !take(x))).toEqual([]);
    expect(["I took 20 from 52 and got 32.", "12 minus 8 is 3.", "28 plus 2 is 30 and 22 more is 52."].filter((x) => take(x))).toEqual([]);
    expect(["6 times 7 is 43.", "I multiplied 6 and 7 and got 43.", "It's 48, I counted by sixes."].filter((x) => !times(x))).toEqual([]);
    expect(["5 times 7 is 36.", "I counted 7, 14, 21, 28, 35."].filter((x) => times(x))).toEqual([]);
    expect(["42 divided by 7 is 5.", "It's 5, I shared them."].filter((x) => !share(x))).toEqual([]);
    expect(["7 times 6 is 42.", "7 times 5 is 36."].filter((x) => share(x))).toEqual([]);
  });
});

describe("a line that ends on the right whole answer", () => {
  const ends = (line: string, question = "52 - 28 = ?", answer = 24) => endClaim(line, question, answer);
  it.each(["The tens are four now, so it's 24.", "4 tens and 12 ones, so 24", "Oh, so it should be 24", "I think it's 24 now", "I took one ten and got twenty-four", "I changed it to 24", "Now I get 24", "Because the tens are four, it's 24",
    "It's two tens and four ones, that's twenty four!", "I got 34 and then I got 24.", "52 take away 28, so it's 24.", "I took 20 and then 8 and then it makes 24."])("gives the answer: %s", (line) => expect(ends(line)).toBe("It's 24."));
  it.each(["The tens are four now, so it's 34.", "The tens are four now, so it's not 24", "Is it 34 or 24?", "My brother says it's 24", "My mom did it, so it's 24", "I looked at the back, so it's 24", "I thought it was 24 but it's 34", "so it's 34, not 24", "24 minus ten is 34",
    "24 or something", "Page 24", "I'm on question 24", "I did page 23, so it's 24", "I got 24 wrong last time", "On the last one I took a ten, so it's 24", "Maybe I take a ten, so it's 24", "I don't know, so it's 24", "I need help, so it's 24", "52 minus 28 is 34, so it's 24",
    "The tens are four now, so it's 24 and ten more is 34", "Everyone has 24", "so it's minus 24", "The tens are four now, so is it 24?", "At first I had a ten, so it's 24", "24, 25, 26"])("does not: %s", (line) => expect(ends(line)).toBeNull());
  it("never counts a number that is also in the question or on the way to the answer", () => {
    expect(ends("Twelve minus eight is four, so it's 4", "52 - 48 = ?", 4)).toBeNull();
    expect(ends("I took the ones away, so it's 20", "40 - 20 = ?", 20)).toBeNull();
    expect(ends("I counted by sixes, so it's 42", "6 × 7 = ?", 42)).toBe("It's 42.");
    expect(ends("so it's 24", "52 - 28 = ?", "24" as never)).toBeNull();
  });
  it("stays quick on a very long line", () => {
    const from = Date.now();
    expect(ends(`${"so it's four and then I got ten, ".repeat(400)}so it's 34`)).toBeNull();
    expect(Date.now() - from).toBeLessThan(1000);
  });
});
