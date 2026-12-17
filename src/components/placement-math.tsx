import { Fragment, type ReactNode } from "react";
import { speakUpperMath, sup } from "@/lib/assessment/bank/grades-6-7/helpers";
import "./placement-math.css";

const mathWord = /^(?:sqrt|xy|xyz|xz|yz)$/;
const mathWords = /\b[A-Za-z]{2,}\b/g;
const expressionOperator = /[=+×÷≤≥<>−⁄]|\d\/\d/;
const marker = /sqrt\(|√\(|\^|\([^()\r\n]+\)[⁄/]\([^()\r\n]+\)/;
const monomial = String.raw`(?:\d+(?:\.\d+)?(?:[a-z][⁰¹²³⁴⁵⁶⁷⁸⁹]*)*|(?:[a-z][⁰¹²³⁴⁵⁶⁷⁸⁹]*)+)`;
const inlineFraction = new RegExp(String.raw`(?<![\w⁰¹²³⁴⁵⁶⁷⁸⁹.])(${monomial})[⁄/](${monomial})(?![\w⁰¹²³⁴⁵⁶⁷⁸⁹⁄/]|\.\d)`);
const adjacentGivens = /(\b[a-z][\t ]*=[\t ]*[+−-]?\d+(?:\.\d+)?(?:[\t ]+[a-z][\t ]*=[\t ]*[+−-]?\d+(?:\.\d+)?)+)/;
const spacedProduct = /(?<![\w.,])(?:\d+(?:\.\d+)?(?:[a-z][⁰¹²³⁴⁵⁶⁷⁸⁹]*)*|[a-z][⁰¹²³⁴⁵⁶⁷⁸⁹]+)(?:[\t ]+(?:[xyz]{2,3}|[a-z][⁰¹²³⁴⁵⁶⁷⁸⁹]*)(?![\w⁰¹²³⁴⁵⁶⁷⁸⁹]))+/g;
const withUnit = /^\d+(?:\.\d+)?[\t ]+[ghlmst](?:[\t ]|$)/;

function spaceOperators(text: string) {
  return text
    .replace(/[\t ]*(<=|>=|[=×<>≤≥])[\t ]*/g, " $1 ")
    .replace(/(?<=[a-z\d⁰¹²³⁴⁵⁶⁷⁸⁹)\]])[\t ]*([+−])[\t ]*/g, " $1 ");
}

function formatMath(text: string) {
  const hasNotation = hasPlacementMath(text);
  const normalized = text
    .replace(/\^(\d+)/g, (_, exponent: string) => [...exponent].map(digit => sup(Number(digit))).join(""))
    .replace(/-(?=[\t ]*[a-z\d(√])/g, "−");
  return normalized.split(adjacentGivens).map((part, index) => {
    // Adjacent labelled givens such as s=8 h=3 already have their own spacing.
    if (index % 2) return part;
    // An operator or the source notation identifies a math run. Only a coefficient or an explicit power starts
    // an implicit product; isolated letters after prose and spaces before units remain as authored.
    const compact = hasNotation || expressionOperator.test(part)
      ? part.replace(spacedProduct, product => withUnit.test(product) ? product : product.replace(/[\t ]+/g, ""))
      : part;
    return spaceOperators(compact);
  }).join("").trimEnd();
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

function afterFractionPrefix(prefix: string, fraction: ReactNode) {
  // Binary operators and already-spaced signs keep their authored space. An adjacent unary sign stays with its stack.
  const sign = /(?:^|[([|=+−±×÷<>≤≥,;:])\s*([+−±])$/.exec(prefix);
  if (!sign) return <>{mathContent(prefix)}{fraction}</>;
  return <>{mathContent(prefix.slice(0, -1))}<span className="placement-signed-fraction">{sign[1]}{fraction}</span></>;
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
  for (const { index } of text.matchAll(/\(/g)) {
    const slash = rootEnd(text, index + 1) + 1;
    if (!slash || !/^[⁄/]\(/.test(text.slice(slash))) continue;
    const end = rootEnd(text, slash + 2);
    // A power after the denominator belongs to it. A stacked fraction would show it on the whole fraction.
    if (end < 0 || /^[\^⁰¹²³⁴⁵⁶⁷⁸⁹]/.test(text.slice(end + 1))) continue;
    const numerator = text.slice(index + 1, slash - 1);
    const denominator = text.slice(slash + 2, end);
    return <>{afterFractionPrefix(text.slice(0, index),
      <Fraction numerator={mathContent(numerator)} denominator={mathContent(denominator)} spoken={`${spokenMath(numerator)} over ${spokenMath(denominator)}`} />)}
      {mathContent(text.slice(end + 1))}</>;
  }

  const root = /(?:(\d+)\s*[⁄/]\s*)?(?:sqrt|√)\(/.exec(text);
  if (!root) {
    const fraction = inlineFraction.exec(text);
    if (!fraction) return text.replaceAll("^", "↑");
    const [printed, numerator, denominator] = fraction;
    // The bank writes rational coefficients before their monomial, for example 1/3x².
    const coefficient = /^\d+$/.test(numerator) ? /^(\d+)([a-z].*)$/.exec(denominator) : null;
    const bottom = coefficient?.[1] ?? denominator;
    const following = (coefficient?.[2] ?? "") + text.slice(fraction.index + printed.length);
    return <>{afterFractionPrefix(text.slice(0, fraction.index),
      <Fraction numerator={numerator} denominator={bottom} spoken={`${spokenMath(numerator)} over ${spokenMath(bottom)}`} />)}
      {mathContent(following)}</>;
  }

  const start = root.index + root[0].length;
  const end = rootEnd(text, start);
  if (end < 0) return text.replaceAll("sqrt(", "√(").replaceAll("^", "↑");

  const radicand = text.slice(start, end);
  const fraction = /^(\d+)[⁄/](\d+)$/.exec(radicand);
  const radical = <span className="placement-radical" role="math" aria-label={spokenMath(`√(${radicand})`)}>
    <span className="placement-radical-sign" aria-hidden="true">√</span>
    <span className="placement-radicand" aria-hidden="true">{fraction
      ? <Fraction numerator={fraction[1]} denominator={fraction[2]} spoken={`${fraction[1]} over ${fraction[2]}`} />
      : mathContent(radicand)}</span>
  </span>;

  const prefix = text.slice(0, root.index);
  const rendered = root[1]
    ? afterFractionPrefix(prefix, <Fraction numerator={root[1]} denominator={radical} spoken={`${root[1]} over ${spokenMath(`√(${radicand})`)}`} />)
    : <>{mathContent(prefix)}{radical}</>;
  return <>{rendered}{mathContent(text.slice(end + 1))}</>;
}

function mathPart(part: string) {
  return part.split(/(\r?\n|[,;][\t ]*(?=[a-z][\t ]*=))/).map((line, index) => {
    const expression = line.trim();
    const formatted = formatMath(expression);
    const typeset = hasPlacementMath(expression) || (formatted !== expression && /[a-z][\t ]*[=<>]/.test(expression));
    if (!expression || !(typeset || expressionOperator.test(expression) || expression !== formatted)) {
      return line;
    }
    const at = line.indexOf(expression);
    // An expression stays together in the report, while surrounding prose can wrap.
    return <Fragment key={index}>{line.slice(0, at)}
      <span className="placement-expression" data-typeset={typeset || undefined}>{mathContent(formatted)}</span>
      {line.slice(at + expression.length)}</Fragment>;
  });
}

/** Leave the prose where it is and recognize math runs between its words. */
export function PlacementMath({ text }: { text: string }) {
  // A written column uses the leading sign to label the second row.
  if (/^\d+\r?\n[+−-]\d+$/.test(text)) return text.replaceAll("-", "−");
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
  return marker.test(text) || inlineFraction.test(text);
}
