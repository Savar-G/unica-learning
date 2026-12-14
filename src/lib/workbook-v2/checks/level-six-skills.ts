// The early teaching forms can also appear in a later sheet's review rows.
type Skills = (expression: string, sheet: number, review: boolean) => boolean;

const grouped = (expression: string) => /\([^()]+\)/.test(expression);
const inside = (expression: string) => /\([^()]*[+−×÷-][^()]*\)/.test(expression);
const multiplicationOrDivision = (expression: string) => /[×÷]/.test(expression);
const twoProducts = (expression: string) => /[×÷].*[+−-].*[×÷]/.test(expression);
const decimalAndFraction = (expression: string) => /\d+\.\d+/.test(expression) && /\d+\/\d+/.test(expression);

const skills = new Map<string, { matches: Skills; failure: string }>([
  ["6-7", {
    matches: expression => inside(expression),
    failure: "requires an operation inside parentheses",
  }],
  ["6-8", {
    matches: expression => !grouped(expression) && multiplicationOrDivision(expression) && /[+−-]/.test(expression),
    failure: "requires multiplication or division before ungrouped addition or subtraction",
  }],
  ["6-9", {
    matches: expression => inside(expression) || multiplicationOrDivision(expression) && /[+−-]/.test(expression),
    failure: "requires a choice between parentheses and operation precedence",
  }],
  ["6-13", {
    matches: (expression, sheet, review) => review || sheet < 7 || /\([^()]*\([^()]+\)[^()]*\)/.test(expression),
    failure: "requires a group inside another group at this practice stage",
  }],
  ["6-16", {
    matches: (expression, sheet, review) => review ||
      (sheet === 6 || sheet === 7
        ? twoProducts(expression) || decimalAndFraction(expression) && inside(expression)
        : decimalAndFraction(expression) && inside(expression)),
    failure: "requires the sheet’s grouped or two-product calculation with a decimal and a fraction",
  }],
]);

export function levelSixSkillProblem(topic: string, firstPage: number, rowId: string, expression: string): string | null {
  const rule = skills.get(topic);
  const sheet = Math.floor((firstPage - 1) / 2) % 10 + 1;
  return rule && !rule.matches(expression, sheet, /review/.test(rowId)) ? rule.failure : null;
}
