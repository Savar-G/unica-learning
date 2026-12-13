import { Fragment, type ReactNode } from "react";
import { speakUpperMath, sup } from "@/lib/assessment/bank/grades-6-7/helpers";
import "./placement-math.css";

const mathWord = /^(?:sqrt|xy|xyz|xz|yz)$/;
const mathWords = /\b[A-Za-z]{2,}\b/g;
const expressionOperator = /[=+×÷≤≥<>−⁄]|\d\/\d/;
const marker = /sqrt\(|√\(|\^|\([^()\r\n]+\)[⁄/]\([^()\r\n]+\)/;

function formatMath(text: string) {
  return text
    .replace(/\^(\d+)/g, (_, exponent: string) => [...exponent].map(digit => sup(Number(digit))).join(""))
    .replace(/(?<=[\d⁰¹²³⁴⁵⁶⁷⁸⁹a-z])[\t ]+(?=[a-z]\b|[xyz]{2,3}\b)/g, (space, at: number, source: string) => {
      // The space in s=8 h=3 separates two givens. The space in 8 h is multiplication.
      const previousValue = /[a-z]\s*=\s*[+−-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(source.slice(0, at));
      const nextLabel = /^[a-z]\s*=/.test(source.slice(at + space.length));
      return previousValue && nextLabel ? space : "";
    })
    .replace(/[\t ]+(?==)/g, "")
    .replace(/-(?=[\t ]*[a-z\d(√])/g, "−");
}

const spokenMath = (text: string) => speakUpperMath(formatMath(text)
  .replaceAll("sqrt(", "√(")
  .replaceAll("^", " to the power of ")
  .replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹])(?=[a-z])/g, "$1 times ")
  .replace(/([xyz])(?=[xyz]\b)/g, "$1 times "));

function Fraction({ numerator, denominator, spoken }: { numerator: ReactNode; denominator: ReactNode; spoken: string }) {
  return <span className="placement-fraction" role="math" aria-label={spoken}>
    <span aria-hidden="true">{numerator}</span>
    <span aria-hidden="true">{denominator}</span>
  </span>;
}

function rootEnd(text: string, start: number): number {
  let depth = 1;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "(") depth++;
    if (text[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

/** Render the bank's ASCII notation and keep the original prompt and the saved answer intact. */
function mathContent(text: string): ReactNode {
  const groupedFraction = /\(([^()\r\n]+)\)[⁄/]\(([^()\r\n]+)\)/.exec(text);
  if (groupedFraction) {
    const [printed, numerator, denominator] = groupedFraction;
    return <>{mathContent(text.slice(0, groupedFraction.index))}
      <Fraction numerator={mathContent(numerator)} denominator={mathContent(denominator)} spoken={`${spokenMath(numerator)} over ${spokenMath(denominator)}`} />
      {mathContent(text.slice(groupedFraction.index + printed.length))}</>;
  }

  const root = /(?:(\d+)\s*[⁄/]\s*)?(?:sqrt|√)\(/.exec(text);
  if (!root) return formatMath(text).replaceAll("^", "↑");

  const start = root.index + root[0].length;
  const end = rootEnd(text, start);
  if (end < 0) return formatMath(text).replaceAll("sqrt(", "√(").replaceAll("^", "↑");

  const radicand = text.slice(start, end);
  const fraction = /^(\d+)[⁄/](\d+)$/.exec(radicand);
  const radical = <span className="placement-radical" role="math" aria-label={spokenMath(`√(${radicand})`)}>
    <span className="placement-radical-sign" aria-hidden="true">√</span>
    <span className="placement-radicand" aria-hidden="true">{fraction
      ? <Fraction numerator={fraction[1]} denominator={fraction[2]} spoken={`${fraction[1]} over ${fraction[2]}`} />
      : mathContent(radicand)}</span>
  </span>;

  return <>{mathContent(text.slice(0, root.index))}
    {root[1] ? <Fraction numerator={root[1]} denominator={radical} spoken={`${root[1]} over ${spokenMath(`√(${radicand})`)}`} /> : radical}
    {mathContent(text.slice(end + 1))}</>;
}

function mathPart(part: string) {
  return part.split(/(\r?\n)/).map((line, index) => {
    const expression = line.trim();
    const typeset = hasPlacementMath(expression);
    if (!expression || !(typeset || expressionOperator.test(expression) || expression !== formatMath(expression))) {
      return line;
    }
    const at = line.indexOf(expression);
    // An expression stays together in the report, while surrounding prose can wrap.
    return <Fragment key={index}>{line.slice(0, at)}
      <span className="placement-expression" data-typeset={typeset || undefined}>{mathContent(formatMath(expression))}</span>
      {line.slice(at + expression.length)}</Fragment>;
  });
}

/** Leave the prose where it is and recognize math runs between its words. */
export function PlacementMath({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let start = 0;
  for (const { 0: word, index } of text.matchAll(mathWords)) {
    if (mathWord.test(word)) continue;
    parts.push(<Fragment key={index}>{mathPart(text.slice(start, index))}{word}</Fragment>);
    start = index + word.length;
  }
  parts.push(<Fragment key={text.length}>{mathPart(text.slice(start))}</Fragment>);
  return parts;
}

export function hasPlacementMath(text: string): boolean {
  return marker.test(text);
}
