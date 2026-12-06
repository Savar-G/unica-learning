// Parse the assignments in a substitution question and build its numeric expression.
const assignment = /([a-z]) = (-?(?:[1-9]\d?\/[1-9]\d?|[1-9]\d?)|0)/;
const promptPattern = new RegExp(`^At ${assignment.source}(?:, ${assignment.source})?, (.+)$`);

export function normalizeSubstitutionPrompt(text: string): string {
  return text.replace(/[−–]/g, "-").replace(/⁄/g, "/").replace(/²/g, "^2").replace(/³/g, "^3");
}

export function substitutedExpression(prompt: string): string | null {
  if (prompt.length > 72) return null;
  const found = promptPattern.exec(prompt);
  if (!found) return null;
  const [, first, firstValue, second, secondValue, expression] = found;
  if (second && first >= second) return null;
  const variables = [...new Set(expression.match(/[a-z]/g) ?? [])].sort();
  const letters = second ? [first, second] : [first];
  if (variables.join("") !== letters.join("")) return null;
  const bind = new Map([[first, firstValue], ...(second ? [[second, secondValue] as const] : [])]);
  return expression
    .replace(/(\d)(?=[a-z])/g, "$1 × ")
    .replace(/[a-z]/g, variable => `(${bind.get(variable)})`);
}
