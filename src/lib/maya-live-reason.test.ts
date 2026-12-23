import { describe, expect, it } from "vitest";
import { againstReason, falseClaim, onlyExplains } from "./maya-live-answer";

type Question = readonly [question: string, answer: number];
const ADD: Question = ["27 + 39 = ?", 66], FRESH: Question = ["18 + 5 = ?", 23], TAKE: Question = ["52 - 28 = ?", 24], TIMES: Question = ["6 × 7 = ?", 42], SHARE: Question = ["42 ÷ 7 = ?", 6], LONG: Question = ["167 + 58 = ?", 225], POINT: Question = ["1.5 + 2.3 = ?", 3.8];
const KNOWN = new Set([27, 39, 16, 6, 66]);

describe("what a child says about how they got the answer", () => {
  it.each<[Question, string[]]>([
    [ADD, [
      "7 minus 9 makes 16.", "20 minus 30 makes 50.", "Seven plus nine is fifteen and twenty plus thirty is fifty.", "Twenty plus thirty is sixty and seven plus nine is sixteen.",
      "I got 15 for 7 plus 9.", "I got 15 from 7 plus 9.", "I got 15 by adding 7 and 9.", "I got 15 when I added 7 and 9.", "I got 15 when I did 7 plus 9.", "I got 60 for 20 plus 30.", "I got 15 because 7 plus 9.",
      "If you add 7 and 9 you get 15.", "Seven plus nine? That's fifteen.", "Adding 7 and 9 gives me 15.", "15 comes from 7 plus 9.", "The sum of 7 and 9 is 15.", "7+9=15", "7 plus 9 is not 16.", "2 tens and 3 tens is 6 tens.", "7 more than 9 is 15.",
    ]],
    [ADD, [
      "I wrote 6 in the ones and 5 in the tens.", "I carried 1 to the tens and 2 to the hundreds.", "I wrote 6 and 1.", "I carried 1 and 6.", "I put 1 with the ones.", "I carried 1, right into the ones.", "I carried 1, to the ones.",
      "I carried 1 and added it to the ones.", "I carried 1 and that went into the ones.", "I carried 6 and wrote 1.", "I carried 1. It went to the ones.", "I put 5 in the tens place.", "I carried the 1 from the tens to the ones.", "I put 16 in the ones.", "I regrouped 2 tens.",
    ]],
    [ADD, [
      "66 because I took 1 from 27 to get 40 left.", "66 because I took 1 from 27 and that makes 40 left.", "66 because I took 1 from 27 and that makes 40 left over.", "I had 15 for the ones.", "I rounded 39 to 50.", "I moved 2 to 39 to make 40.", "I split 27 into 10 and 7.",
      "I made 39 into 40 and 27 into 28.", "I counted down from 39.", "I counted 40, 41, 42.", "I multiplied them.", "I doubled 27.", "I borrowed 1 ten.", "half of 66 is 30.", "57 plus 9 is 65.", "50 plus 16 is 56.",
    ]],
    [FRESH, [
      "8 minus 5 makes 13.", "Eight plus five is twelve and ten plus ten is twenty.", "I got 12 for 8 plus 5.", "I got 12 from 8 plus 5.", "I got 12 by adding 8 and 5.", "I got 12 when I added 8 and 5.", "23 because I took 2 from 5 to get 20 left.",
      "23 because I took 2 from 5 and that makes 20 left.", "I took 3 from 5 and made 20.", "I counted 18, 19, 20.", "I counted on 6.", "18 plus 3 is 20 and 2 more is 23.",
    ]],
    [TAKE, ["12 minus 8 is 3.", "50 minus 20 is 20.", "I borrowed 2.", "I took away 30 and added 3 back.", "I took 30 from 52 and got 24.", "I counted up from 52.", "I carried 1.", "28 plus 2 is 30 and 20 more is 52.", "52 minus 28 is 34."]],
    [TIMES, ["6 times 7 is 43.", "6 plus 7 is 42.", "I added 6 and 7.", "5 times 7 is 35, plus 7 is 43."]],
    [SHARE, ["7 times 6 is 40.", "42 minus 7 is 6.", "I multiplied them."]],
    [LONG, ["7 plus 8 is 14.", "I carried 2.", "60 plus 50 is 100.", "I put 2 in the ones."]],
    [POINT, ["1 plus 2 is 4.", "0.5 plus 0.3 is 0.9.", "1.5 plus 2.3 is 3.7."]],
  ])("counts as false for %j", (question, lines) => {
    expect(lines.filter((x) => !falseClaim(x, ...question))).toEqual([]);
    expect(lines.filter((x) => !againstReason(x, ...question))).toEqual([]);
  });

  it.each<[Question, string[]]>([
    [ADD, [
      "7 plus 9 is 16.", "66 because I took 1 from 27 to make 40", "66 because I added 20 and 30 and got 50, and 7 and 9 and got 16", "66 because I added 7 and 9 and got 16 and then 1 and 2 and 3 and got 6", "I carried the 1 from the ones to the tens",
      "I carried the 1 right over to the tens column", "I wrote 6 and carried 1 and put it in the tens", "66 because I added 27 and 40 and got 67 and took away 1", "I added the ones first, 7 plus 9 is 16, then I carried the 1 and did 1 plus 2 plus 3 is 6, so 66.",
      "I did 20 plus 30 and that's 50, then 7 plus 9 is 16, then 50 plus 16 is 66.", "I counted on from 39.", "I added them in my head.", "I rounded 39 to 40 and then took away 1.", "I split 27 into 20 and 7.", "I made 39 into 40 and 27 into 26 and added them.", "I did 40 plus 26 is 66.",
      "I took one from 27 and gave it to 39 so it's 40 plus 26.", "I used my fingers.", "I just added.", "2 tens and 3 tens is 5 tens.", "27 plus 30 is 57, plus 9 is 66.", "I put 6 in the ones and 6 in the tens.", "7+9=16",
    ]],
    [FRESH, ["23 because I took 2 from the 5 and made 20", "23 because I counted up 5 from 18", "23 because I added 8 and 5 and got 13 and carried the ten", "18 plus 2 is 20 and 3 more is 23.", "I counted 19, 20, 21, 22, 23.", "I took 2 from 5 and gave it to 18."]],
    [TAKE, ["52 minus 20 is 32, minus 8 is 24.", "28 plus 2 is 30 and 22 more is 52.", "I took away 30 and added 2 back.", "I borrowed a ten and 12 minus 8 is 4.", "I added 2 to both, 54 minus 30 is 24."]],
    [TIMES, ["6 times 7 is 42.", "5 times 7 is 35, plus 7 is 42.", "I counted by 7s."]],
    [SHARE, ["7 times 6 is 42.", "42 divided by 7 is 6."]],
    [LONG, ["7 plus 8 is 15.", "I wrote 5 and carried 1 and then 1 plus 6 plus 5 is 12.", "167 plus 60 is 227 minus 2 is 225."]],
    [POINT, ["1 plus 2 is 3.", "0.5 plus 0.3 is 0.8."]],
  ])("counts as true for %j", (question, lines) => {
    expect(lines.filter((x) => falseClaim(x, ...question))).toEqual([]);
    expect(lines.filter((x) => againstReason(x, ...question))).toEqual([]);
  });

  it("gives no credit for a true step that leads to another answer", () => {
    const lines = ["I got 57, 7 plus 9 is 16.", "It's 56 because 7 and 9 is 16.", "I got 56, 7 plus 9 is 16.", "My answer is 56. Seven plus nine is sixteen."];
    expect(lines.filter((x) => !againstReason(x, ...ADD))).toEqual([]);
  });

  it("knows a new answer from an explanation of the old one", () => {
    const changed = ["My answer is 56. Seven plus nine is sixteen.", "It's 56, I carried the 1.", "I got 56, 7 plus 9 is 16.", "I get 56, that's 50 and 6.", "That's 56, 50 and 6.", "The answer is 56, I added 7 and 9 and got 16.", "I got 76 because I carried the 1.", "It equals 56, 7 plus 9 is 16.", "7 plus 9 is 16 so it's 56.", "7 plus 9 is 16, 20 plus 30 is 40, 56."];
    const explained = ["30 plus 39 is 69, take away 3 is 66.", "7 and 9 is 16 and 20 and 30 is 50.", "I took 1 off 27 and added it to 39.", "I got 16 and then 50.", "I added 7 and 9 and that's 16, and 20 and 30 is 50, so 66.", "I did 27 plus 40 is 67, minus 1 is 66."];
    expect(changed.filter((x) => onlyExplains(x, ...ADD, KNOWN))).toEqual([]);
    expect(explained.filter((x) => !onlyExplains(x, ...ADD, KNOWN))).toEqual([]);
  });
});
