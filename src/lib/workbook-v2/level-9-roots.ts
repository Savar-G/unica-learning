import { greatestCommonDivisor } from "./written-numbers";
import { readRadicalSum, squareFree } from "./shapes/read-radical-expression";

const radicalText = (text: string) => text.trim().replace(/[−–]/g, "-").replace(/[⁄∕]/g, "/")
  .replace(/\s+/g, "").replace(/√(?:\((\d+(?:\/\d+)?)\)|(\d+))/g, (_, grouped, bare) => `sqrt(${grouped ?? bare})`);

function collected(text: string): boolean {
  const group = /^\((.+)\)(?:\/([1-9]\d{0,3}))?$/.exec(text);
  const body = group?.[1] ?? text;
  const denominator = Number(group?.[2] ?? 1);
  const terms = body.match(/[+-]?(?:\d{0,4}sqrt\(\d{1,4}\)|\d{1,4})(?:\/[1-9]\d{0,3})?/g);
  if (!terms || terms.join("") !== body || terms.slice(1).some(term => !/^[+-]/.test(term))) return false;
  if (group && ((!group[2] && terms.length !== 1) || (group[2] && denominator === 1))) return false;
  const seen = new Set<number>();
  let common = denominator;
  for (const term of terms) {
    const [, coefficient, radical, divisor] = /^([+-]?\d*)(?:sqrt\((\d+)\))?(?:\/(\d+))?$/.exec(term)!;
    const n = Number(coefficient.replace(/^[+-]$/, "") || 1), root = Number(radical ?? 1);
    const bottom = Number(divisor ?? 1);
    if (n === 0 && (body !== "0" || group)) return false;
    if (seen.has(root) || (radical && (root < 2 || squareFree(root).outside !== 1)) ||
      (divisor && (bottom === 1 || group?.[2] || greatestCommonDivisor(n, bottom) !== 1))) return false;
    seen.add(root);
    common = greatestCommonDivisor(common, n);
  }
  return common === 1;
}

type RootReading = { value: string; finished: boolean; irrationalDenominator: boolean };

export function readLevel9Root(raw: string): RootReading | null {
  if (raw.length > 100 || /\d\s+\d/.test(raw)) return null;
  const written = radicalText(raw);
  const expression = written.replace(/(\d|\))(?=sqrt\()/g, "$1×").replace(/[·*]/g, "×").replaceAll("²", "^2");
  const root = readRadicalSum(expression);
  return root && { ...root, finished: collected(written) };
}

export function readLevel9Quadratic(raw: string): RootReading | null {
  if (raw.length > 100) return null;
  const terms = raw.trim().split(/\s*(?:,|\bor\b)\s*/).map(term =>
    term.replace(/^x\s*=\s*/, "").trim().replaceAll("+/-", "±"));
  if (terms.length > 2) return null;
  const paired = terms.length === 1 && terms[0].includes("±");
  const branches = paired ? ["-", "+"].map(sign => terms[0].replace("±", sign)) : terms;
  const roots = branches.map(readLevel9Root);
  if (!roots.every(root => root !== null)) return null;
  const values = roots.map(root => root.value).sort();
  if (values.length === 2 && values[0] === values[1]) return null;
  return {
    value: values.join(", "),
    finished: roots.every(root => root.finished),
    irrationalDenominator: roots.some(root => root.irrationalDenominator),
  };
}
