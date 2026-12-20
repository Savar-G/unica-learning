import { expect, it } from "vitest";
import { describeMixtureTotal, MIXTURE_TOTAL_FORMS, recoverMixtureTotal } from "./mixture-story";
import { wordThreeQuantities } from "./word-three-quantities";
import { wordTwoEquations } from "./word-two-equations";

it.each(MIXTURE_TOTAL_FORMS)("reads the two-weight %s problem from the printed givens", form => {
  const suffix = describeMixtureTotal(form, "B", 26, 46);
  const prompt = `Mix A has 2 clay beads and 3 glass beads. It weighs 26 g. Mix B has 4 of the clay beads and 5 of the glass beads. ${suffix} Find the weight of each kind in grams.`;
  const read = wordTwoEquations.solveAgain([prompt, "Clay beads (g)□", "Glass beads (g)□"]);
  expect(read?.answer.parts.map(part => part.value)).toEqual(["4", "6"]);
  expect(wordTwoEquations.readLimits({ prompts: [prompt] }).ok).toBe(true);
  expect(wordTwoEquations.solveAgain([prompt, "Glass beads (g)□", "Clay beads (g)□"])).toBeNull();
  expect(wordTwoEquations.solveAgain([prompt.replace("4 of the clay beads and 5", "2 of the clay beads and 5"),
    "Clay beads (g)□", "Glass beads (g)□"])).toBeNull();
});

type Amounts = [number, number, number];
type Trial = { amounts: Amounts; weight: number };

it.each(MIXTURE_TOTAL_FORMS)("recovers independent three-weight totals from the %s problem", form => {
  const trial = { items: ["wooden pegs", "brass clips", "steel hooks"] as [string, string, string],
    trials: [
      { amounts: [1, 2, 3] as Amounts, weight: 29 },
      { amounts: [3, 1, 2] as Amounts, weight: 25 },
      { amounts: [2, 3, 0] as Amounts, weight: 18 },
    ] as [Trial, Trial, Trial],
    form };
  expect(wordThreeQuantities.readLimits({ stories: [trial] }).ok).toBe(true);
  const working = wordThreeQuantities.workedSteps!(trial).map(step => step.text);
  expect(working[0]).toBe("Let x, y and z be the weights in grams of one wooden peg, one brass clip and one steel hook.");
  expect(working[1]).toBe("(1) x + 2y + 3z = 29; (2) 3x + y + 2z = 25; (3) 2x + 3y = 18");
  expect(working[2]).toMatch(/^\(2\) - 3×\(1\):/);
  expect(working[3]).toMatch(/^\(3\) - 2×\(1\):/);
  expect(working.slice(4, -1)).toEqual(expect.arrayContaining([
    expect.stringMatching(/so z = 6\.$/),
    expect.stringMatching(/^Put z = 6.*so y = 4\.$/),
    expect.stringMatching(/^Put y = 4 and z = 6.*so x = 3\.$/),
  ]));
  expect(working.at(-1)).toBe("The weights are 3 g, 4 g and 6 g, respectively.");

  const drawn = wordThreeQuantities.face(trial);
  if (drawn.kind !== "fields") throw new Error("The story must have three labelled fields");
  const rows = [drawn.prompt, ...drawn.rows.map(row => row.label + "□")];
  expect(wordThreeQuantities.solveAgain(rows)?.answer.parts.map(part => part.value)).toEqual(["3", "4", "6"]);
  expect(wordThreeQuantities.solveAgain([drawn.prompt.replace("C uses (2,3,0)", "C uses (1,2,3)"), ...rows.slice(1)])).toBeNull();
});

it("does not recover a nonpositive mass, an odd doubled mass or the wrong mixture", () => {
  expect(recoverMixtureTotal("Mix C weighs 5 g less than mix A.", "C", 5)).toBeNull();
  expect(recoverMixtureTotal("Two copies of mix C weigh 29 g altogether.", "C", 18)).toBeNull();
  expect(recoverMixtureTotal("Mixes A and B together weigh 25 g.", "C", 18)).toBeNull();
  const directChange = { items: ["wooden pegs", "brass clips", "steel hooks"], form: "comparison",
    trials: [{ amounts: [1, 2, 1], weight: 17 }, { amounts: [2, 1, 2], weight: 22 }, { amounts: [2, 2, 1], weight: 20 }] };
  expect(wordThreeQuantities.readLimits({ stories: [directChange] }).ok).toBe(false);
});
