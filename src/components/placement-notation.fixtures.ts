// Invented examples of the notation seen in the Grade 7–8 walkthrough.
const cases = [
  { form: "powers", prompt: "At t = -3/10, t^2 - t=□", visible: "t² − t", fractions: [["3", "10"]] },
  { form: "bracket power", prompt: "(z + 4)^3=□", visible: "(z + 4)³", fractions: [] },
  { form: "monomial quotient", prompt: "(18 u^4)/(27 u^4)=□", visible: "u⁴", fractions: [["18u⁴", "27u⁴"]] },
  { form: "nested monomial quotient", prompt: "((3/7) z^4)/((5/9) z^4)=□", visible: "z⁴", fractions: [["3", "7"], ["5", "9"]] },
  { form: "sum of fractions", prompt: "(2/11 + 4/13)=□", visible: " + ", fractions: [["2", "11"], ["4", "13"]] },
  { form: "fractional coefficient", prompt: "−5/17z^2+6=□", visible: "z² + 6", fractions: [["5", "17"]] },
] as const;

export function notationFixtures() {
  for (const { prompt } of cases) {
    if (/\bfixture\b/i.test(prompt) || !/[a-z0-9)][⁄/^]/i.test(prompt)) {
      throw new Error("Placement notation tests require a mathematical prompt in every case");
    }
  }
  return cases;
}
