import { faceTokenText, type Face } from "../contract";
import { evaluateExpression } from "../shapes/rational-expression";

export interface SolutionQuestion { shape: string; face: Face }
export interface SolutionForm { id: string; label: string; preferred?: boolean }
type FormHook = (question: SolutionQuestion) => readonly SolutionForm[];

const form = (id: string, label: string, preferred?: boolean): SolutionForm => ({ id, label, ...(preferred && { preferred }) });

/** Shapes which teach the same method share an introduction. Unlisted shapes introduce their own form. */
const shapeForms = new Map<string, SolutionForm>([
  ["fact.mul", form("whole-multiplication", "whole-number multiplication")],
  ["mul.line-recall", form("whole-multiplication", "whole-number multiplication")],
  ["mul.line", form("whole-multiplication", "whole-number multiplication")],
  ["div.fact", form("inline-division", "division on a line")],
  ["div.check", form("division-check", "checking a quotient and remainder")],
  ["lcm.pair", form("lcm-pair", "lowest common multiples")],
  ["story", form("word-problem", "word problems")],
]);

function mathText(face: Face): string {
  return face.kind !== "equation" ? "" : face.tokens.flatMap(token => "blank" in token ? [] : [faceTokenText(token)]).join(" ")
    .replace(/\s*[/⁄]\s*/g, "/").replace(/\s+/g, " ").trim();
}

const term = "(?:\\d+ \\d+/\\d+|\\d+/\\d+|\\d+)";
const additive = new RegExp("^(" + term + ")\\s*([+−-])\\s*(" + term + ")$");
const multiplicative = new RegExp("^(" + term + ")\\s*([×÷])\\s*(" + term + ")$");
const mixed = /^\d+ \d+\/\d+$/;
const fraction = /(?:^| )(\d+)\/(\d+)$/;

function fractionForms(question: SolutionQuestion): SolutionForm[] {
  const match = additive.exec(mathText(question.face).split("=", 1)[0].trim());
  if (!match) return [];
  const [, left, sign, right] = match;
  const numbers = [left, right];
  const fractions = numbers.flatMap(number => {
    const parts = fraction.exec(number);
    return parts ? [{ top: Number(parts[1]), bottom: Number(parts[2]) }] : [];
  });
  if (!fractions.length) return [];
  const add = sign === "+";
  const operation = add ? "add" : "subtract";
  const forms: SolutionForm[] = [];
  const mixedCount = numbers.filter(number => mixed.test(number)).length;
  if (fractions.length === 1) {
    forms.push(add && mixedCount === 1 ? form("add-whole-and-mixed", "adding a whole number and a mixed number", true)
      : form(operation + "-whole-and-fraction", add ? "adding a whole number and a fraction" :
        "subtracting with a whole number and a fraction", mixedCount === 1));
  } else if (mixedCount === 1) {
    forms.push(form(operation + "-mixed-and-fraction", add ? "adding a mixed number and a fraction" : "subtracting with a mixed number and a fraction"));
  } else if (mixedCount === 2) {
    forms.push(form(operation + "-mixed-numbers", add ? "adding two mixed numbers" : "subtracting two mixed numbers"));
  } else {
    forms.push(form(operation + "-fractions", add ? "adding fractions" : "subtracting fractions"));
  }
  if (!add && fractions.length === 1 && !fraction.test(left)) {
    const subtractingMixed = mixed.test(right);
    forms.push(subtractingMixed
      ? form("borrow-whole-minus-mixed", "borrowing when subtracting a mixed number from a whole number", true)
      : form("borrow-whole-minus-fraction", "borrowing when subtracting a fraction from a whole number", true));
  }
  if (fractions.length === 2) {
    const [a, b] = fractions;
    if (a.bottom !== b.bottom) forms.push(form("rewrite-then-" + operation, add ? "rewriting a fraction and then adding" : "rewriting a fraction and then subtracting"));
    const fractionSum = a.top * b.bottom + b.top * a.bottom;
    const oneWhole = a.bottom * b.bottom;
    const carries = add && fractionSum >= oneWhole;
    const borrows = !add && a.top * b.bottom < b.top * a.bottom;
    if (a.bottom % b.bottom !== 0 && b.bottom % a.bottom !== 0) {
      const kind = mixedCount === 0 ? "proper" : mixedCount === 1 ? "one-mixed" : "two-mixed";
      const operands = mixedCount === 0 ? "two fractions" : mixedCount === 1 ? "a mixed number and a fraction" : "two mixed numbers";
      const id = "rewrite-both-" + kind + "-then-" + operation;
      const label = `rewriting both denominators when ${add ? "adding" : "subtracting"} ${operands}`;
      forms.push(form(id, label, true));
      if (carries) forms.push(form(id + "-and-carry", label + " and carrying one whole", true));
      if (borrows) forms.push(form(id + "-and-borrow", label + " and borrowing one whole", true));
    }
    if (carries) {
      forms.push(form("fraction-carry", "carrying a fraction sum into the whole number"));
      if (mixedCount === 1) forms.push(form("one-mixed-carry", "carrying when adding a mixed number and a fraction"));
      if (mixedCount === 2) forms.push(form("two-mixed-carry", "carrying when adding two mixed numbers"));
      if (fractionSum > oneWhole) {
        const remaining = mixedCount === 0 ? "fraction" : mixedCount === 1 ? "one-mixed" : "two-mixed";
        const label = mixedCount === 0 ? "carrying a fraction sum and keeping its fraction part"
          : mixedCount === 1 ? "carrying a mixed-number and fraction sum" : "carrying a sum of two mixed numbers";
        forms.push(form(remaining + "-carry-with-fraction", label, true));
      }
    }
    if (question.shape === "frac.add-both-guided") {
      forms.push(form("add-with-two-rewrite-boxes", "writing both numerators before adding"));
    }
    if (borrows) {
      forms.push(form("fraction-borrow", "borrowing a whole in fraction subtraction"));
      if (mixedCount === 2) {
        forms.push(form("borrow-two-mixed", "borrowing when subtracting two mixed numbers", true));
        if (a.bottom !== b.bottom) forms.push(form("borrow-two-mixed-after-rewrite", "rewriting and borrowing when subtracting two mixed numbers", true));
      }
    }
  }
  return forms;
}

function fractionProductForms(face: Face): SolutionForm[] {
  const match = multiplicative.exec(mathText(face).split("=", 1)[0].trim());
  if (!match) return [];
  const [, left, sign, right] = match;
  const operandKind = (value: string) => mixed.test(value) ? "mixed" : fraction.test(value) ? "fraction" : "whole";
  const operands = [operandKind(left), operandKind(right)];
  if (operands.every(kind => kind === "whole")) return [];
  const multiply = sign === "×";
  if (multiply) operands.sort();
  const [first, second] = operands;
  const label = (kind: string) => kind === "fraction" ? "a fraction" : "a " + kind + " number";
  const description = multiply ? "multiplying " + label(first) + " and " + label(second)
    : "dividing " + label(first) + " by " + label(second);
  const id = (multiply ? "product" : "quotient") + "-" + first + "-" + second;
  const forms = [form(id, description)];
  if (id === "product-fraction-mixed" || id === "product-fraction-whole") {
    const result = evaluateExpression(left + " × " + right);
    if (result && result.bottom > 1 && result.top > result.bottom) {
      forms.push(form(id + "-to-mixed", description + " and turning the product into a mixed number", true));
    }
  }
  return forms;
}

/** New registered bank hooks add level-specific forms without removing the shared forms. */
const additionalForms = {
  // Existing banks may still request this hook. Mixed-number forms are now required for every book.
  "mixed-number-operands": (_question: SolutionQuestion): readonly SolutionForm[] => [],
} satisfies Readonly<Record<string, FormHook>>;

export type SolutionFormHook = keyof typeof additionalForms;
export const SOLUTION_FORM_HOOKS = Object.keys(additionalForms) as SolutionFormHook[];

export function formsForQuestion(question: SolutionQuestion, hooks: readonly SolutionFormHook[] = []): readonly SolutionForm[] {
  const { face, shape } = question;
  const computed = [...fractionForms(question), ...fractionProductForms(face)];
  if (face.kind === "bracket") computed.push(form("long-division", "long division"));
  if (shape.startsWith("frac.rewrite") && face.kind === "equation") {
    const count = face.tokens.filter(token => "blank" in token).length || mathText(face).split("=").length - 1;
    if (count > 0) computed.push(form("rewrite-" + count, count === 1 ? "rewriting one fraction" : "rewriting " + (count === 2 ? "two" : "three") + " fractions together"));
  }
  const mapped = computed.length ? computed : [shapeForms.get(shape) ?? form(shape, shape.replace(/[.-]/g, " "))];
  return [...mapped, ...hooks.flatMap(hook => additionalForms[hook](question))];
}

export function formMethod(formId: string): string | undefined {
  if (formId === "add-whole-and-fraction") return "Write the whole and fraction together.";
  if (formId === "add-whole-and-mixed") return "Add the whole numbers. Keep the fraction part.";
  if (formId === "fraction-carry") return "Add. Carry one whole.";
  if (formId === "add-mixed-and-fraction") return "Keep the whole number. Add the top numbers.";
  if (formId === "add-mixed-numbers") return "Add the whole numbers. Then add the top numbers.";
  if (formId === "rewrite-then-add") return "Match bottom numbers. Add.";
  if (formId === "rewrite-then-subtract") return "Match bottom numbers. Subtract.";
  if (formId === "subtract-whole-and-fraction") return "Subtract the whole numbers.";
  if (formId === "subtract-mixed-numbers") return "Subtract whole and fraction parts.";
  if (formId === "fraction-borrow") return "Borrow one whole. Subtract.";
  if (formId === "inline-division") return "Divide into equal groups.";
  if (formId === "division-check") return "Multiply the quotient and divisor. Add the remainder.";
  return undefined;
}
