import { describe, expect, it } from "vitest";
import { corrected, type MathFix } from "./maya-live-math";

const fix = (wrong: string, reason: string, line = 0): MathFix => ({ spot: { turn: 1, line }, wrong, reason, ask: "" });
const FIFTEEN = fix("Seven plus nine is fifteen.", "7 + 9 is 16.");
const TWO = [fix("Seven plus nine is fifteen.", "7 + 9 is 16."), fix("Seven plus eight plus one is seventeen.", "7 + 8 + 1 is 16.", 1)];
const PRAISE = fix("That's right!", "27 plus 39 is 66.");
const cleared = (fixes: MathFix[], said: string) => corrected(fixes, said).map((x) => fixes.indexOf(x));

describe("which spoken sentence takes a mistake back", () => {
  it.each(["Actually, seven plus nine is sixteen.", "Seven plus nine is sixteen.", "Actually, 7 + 9 = 16.", "Sorry, that's sixteen, not fifteen.", "Oh wait, actually it's sixteen.", "I got that wrong, it's sixteen.", "My mistake, sixteen."])("takes %s", (said) => {
    expect(cleared([FIFTEEN], said)).toEqual([0]);
  });

  it.each([
    "I meant the other column.", "Actually, your first step was right, but your answer is wrong.", "Eight plus eight is sixteen.", "Sixteen is an even number.", "Actually, eight plus eight is sixteen.", "Sorry, what about the tens?",
    "Actually, seven plus…", "Is seven plus nine sixteen?", "Actually,", "Sorry, I got the 3 tens wrong.",
  ])("does not take %s", (said) => {
    expect(cleared([FIFTEEN], said)).toEqual([]);
  });

  it.each(["Actually, that's not right.", "Sorry, that's not quite right.", "Actually, I was wrong."])("takes back praise with %s", (said) => {
    expect(cleared([PRAISE], said)).toEqual([0]);
  });

  it("clears one of two sums that share numbers", () => {
    expect(cleared(TWO, "Actually, seven plus nine is sixteen.")).toEqual([0]);
    expect(cleared(TWO, "Actually, seven plus eight plus one is sixteen.")).toEqual([1]);
    expect(cleared(TWO, "Actually, it's sixteen.")).toHaveLength(1);
  });
});
