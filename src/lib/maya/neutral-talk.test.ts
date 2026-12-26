import { describe, expect, it } from "vitest";
import { asksSum, neutralTalk } from "./neutral-talk";

const Q = "27 + 39 = ?";
describe("Maya's neutral words", () => {
  it.each([
    "We've got 27 plus 39.", "We've got twenty seven plus thirty nine.", "What do 27 and 39 make?", "What's your first idea for 27 plus 39?", "For 27 plus 39, what's your first idea?",
    "Add 27 and 39.", "What is the sum of 27 and 39?", "Look at 27 plus 39.", "Wanna try 27 + 39?", "What do you get when you put 27 and 39 together?",
  ])("asks the sum itself: %s", (line) => {
    expect(asksSum(Q, line)).toBe(true);
    expect(neutralTalk(Q, line)).toBe(true);
  });
  it.each([
    "What do 27 and 39 make if we add on one more?", "What do you get if you multiply 27 and 39?", "What is 27 plus 39 minus 2?", "What is 27 plus 39 plus 1?", "What's the difference between 27 and 39?",
    "What's half of 27 plus 39?", "What's 2 times 27 plus 39?", "What's 27 plus 39 take away 3?", "How much more is 39 than 27?", "What's 7 plus 39?", "What's 39 minus 27?",
  ])("asks something else: %s", (line) => {
    expect(asksSum(Q, line)).toBe(false);
    expect(neutralTalk(Q, line)).toBe(false);
  });
  it.each([
    "Let's add on one at a time.", "Try adding on one.", "Add on one more.", "How would you start this one ten?", "Start with 27 and 39 and add on one at a time.", "Try adding from the right.", "Seven and nine is sixteen.", "Go up one at a time.", "Add them.",
  ])("counts as a hint: %s", (line) => { expect(neutralTalk(Q, line)).toBe(false); });
  it.each(["Hi there, I'm Maya, your AI tutor.", "What's your first idea?", "Want one quick try on your own?", "Here's another one.", "Do you want to try one more?", "Take your time.", "How did you get that?", "Tell me more.", "Let's do this one together.", "Hi, nice to meet you!", "It's good to meet you.", "How would you start 27 plus 39?", "How would you start this one?", "How would you start this question?"])("is not a hint: %s", (line) => {
    expect(neutralTalk(Q, line)).toBe(true);
  });
  it("tells the story of a word problem from a hint about it", () => {
    const mia = "Mia has 27 apples and gets 39 more. How many apples does she have now?", tom = "Tom had 52 marbles. He lost 28 of them. How many marbles are left?", ana = "Ana has 27 red beads and 39 blue beads. How many beads does she have altogether?";
    const hints: [string, string[]][] = [
      [mia, ["Think about the word more.", "She has more now.", "It's more, so the answer is more.", "What's that together?", "What are the numbers together?", "Let's work out what she has together.", "More?", "Does she have more now?", "Mia has 39.", "How many more?", "27 and 39.", "27 more.", "Get them all together.", "Put them together.", "Let's do 27 apples and 39 apples.", "Is it more or less?", "How many apples is 27 and 39?", "Let's look at it all together.", "The answer is more than 39."]],
      [tom, ["He lost some, so take them away.", "How many more?", "Think about the word lost.", "He has less now.", "So it is less.", "He lost them.", "Tom lost 52."]],
      [ana, ["How many beads together?", "What's the total?", "So altogether.", "27 beads and 39 beads."]],
    ];
    const story: [string, string[]][] = [
      [mia, ["How many apples does Mia have now?", "Mia has 27 apples.", "So Mia has 27 apples and gets 39 more.", "Let's look at this problem together.", "Let's do this one together.", "How many now?", "Okay, the problem says Mia has twenty-seven apples and gets thirty-nine more."]],
      [tom, ["Tom had 52 marbles.", "He lost 28 of them.", "So how many are left?"]],
      [ana, ["How many beads does she have altogether?", "Ana has 27 red beads and 39 blue beads.", "How many altogether?"]],
    ];
    expect(hints.flatMap(([problem, lines]) => lines.filter((x) => neutralTalk(problem, x)))).toEqual([]);
    expect(story.flatMap(([problem, lines]) => lines.filter((x) => !neutralTalk(problem, x)))).toEqual([]);
  });
  it("tells a hint made only of small words from talk about the problem", () => {
    const tom = "Tom had 52 marbles. He lost 28 of them. How many marbles are left?", bags = "There are 6 bags with 7 apples in each bag. How many apples are there in all?", kids = "Mom has 42 grapes for 7 children. How many grapes does each child get?";
    const hints = [
      "Take that from what you started with.", "Let's take that from what we started with.", "What if you take that from what you started with?", "Take the last from the first.", "Take it from there.", "Start with the first and go from there.",
      "What did we start with?", "Think about what you started with.", "Share it.", "Share them.", "What if we share it?", "Do it again and again.", "What's that in all?", "What do we get in all?", "Get all of them.", "What if we take some?", "How far is it to that?", "What do you get if you take this from that?", "Start from the last.", "You take some, so?",
      "Work out the last bit first.", "Do the last step, first.", "Do the last part, but do it first.", "Can you start with the last bit?", "Try doing the last bit first.", "Do the last thing first.", "What about this bit?", "Start with the first thing.", "Share what you have first.", "Share what you have and see how many you get.", "Can you start with what you had at first?", "Would you like to start with the last bit?", "Think about what you had.", "Look at what we got at the start.",
    ];
    const talk = [
      "Take your time.", "Take a look.", "Take another look at the question.", "Take a quick guess.", "Take a moment and think.", "Okay, take a breath.", "Where would you start?", "How would you like to start?", "What would you like to start with?", "Ready to start?", "Let's get started.", "Let's start.", "Let's start with the question.", "Let's start with your first idea.",
      "Start with what you know.", "How did you start?", "Share your idea.", "Can you share what you think?", "Share how you got that.", "Do you want to share that with me?", "I'd love to hear from you.", "Can you read it from the start?", "This is from your workbook.", "How far did you get?", "Try again.", "Take it slow.",
      "Can you start with your idea?", "Where do you want to start with this?", "Tell me what you have so far.", "Do you know what you have to do?", "Share what you know.", "Share what you're thinking.", "Want a little help?", "What would you try first?", "What's the first thing you notice?", "What's your next step?",
    ];
    for (const problem of [tom, bags, kids]) {
      expect(hints.filter((x) => neutralTalk(problem, x))).toEqual([]);
      expect(talk.filter((x) => !neutralTalk(problem, x))).toEqual([]);
    }
    expect(neutralTalk(bags, "How many apples are there in all?")).toBe(true);
    expect(neutralTalk("Sam takes 3 pens from a box of 10. How many are left?", "Sam takes 3 pens from a box of 10.")).toBe(true);
  });
  it("knows each kind of sum by its own words", () => {
    expect(asksSum("52 - 28 = ?", "What would you try first for 52 minus 28?")).toBe(true);
    expect(asksSum("52 - 28 = ?", "What's 52 plus 28?")).toBe(false);
    expect(asksSum("52 - 28 = ?", "Take away 28 from 52.")).toBe(true);
    expect(asksSum("6 × 7 = ?", "What's six times seven?")).toBe(true);
    expect(asksSum("6 × 7 = ?", "What's six plus seven?")).toBe(false);
    expect(asksSum("42 ÷ 7 = ?", "What's 42 divided by 7?")).toBe(true);
    expect(asksSum("42 ÷ 7 = ?", "What's 42 minus 7?")).toBe(false);
  });
  it.each(["Find the sum of 27 and 39.", "What do you get if you put 27 and 39 together?", "What's 27 + 39?", "What is 27 plus 39?", "Add 27 and 39.", "Is it 27 - 39?", "What's the total?", "How many are there altogether?", "What is the difference between 27 and 39?",
    "We need a sum.", "Let's make a sum.", "We need to work out a total.", "What's our total?", "What's your total?", "What is 27 and 39?", "How much is 27 and 39?", "What is twenty-seven and thirty-nine?", "So, 27 and 39.", "The question is 27, 39.", "How much is 27 stickers and 39 stickers?", "How many do they make together?", "Are 27 and 39 the numbers?",
  ])("counts as a hint for a word problem that does not say it: %s", (line) => {
    const story = "Leah has 27 stickers. Sam gives her 39 more. How many stickers does Leah have now?";
    expect(neutralTalk(story, line)).toBe(false);
    expect(asksSum(story, line)).toBe(false);
  });
  it.each(["Leah has 27 stickers and Sam gives her 39 more.", "So, Leah has 27 stickers, and Sam gives her 39 more. How many now?", "How many stickers does Leah have now?", "What's your first idea?", "Okay, Leah has twenty-seven stickers. Sam gives her thirty-nine more.", "Let's look at this problem together."])("only reads a word problem out: %s", (line) => {
    expect(neutralTalk("Leah has 27 stickers. Sam gives her 39 more. How many stickers does Leah have now?", line)).toBe(true);
  });
});
