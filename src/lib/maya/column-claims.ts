// The child's claims about written digits, totals and carries in an addition column ("I write 6 in the ones and carry the
// 1"): one shared reader, and the checks session.ts runs on it.
import type { OperationPackage, WorkedStep } from "@/lib/question-package";
import { committedText, readNumbers, retainedText, valuesIn } from "./numbers";
import { readOptionsFor } from "./fractions";

const CLAIM_WORDS = "zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand";
const CLAIM_NUMBER = new RegExp(`^\\s+(?:(?:down|the|a|an|number|digit|it|as)\\s+)*([+-]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?|(?:${CLAIM_WORDS})(?:[ -](?:${CLAIM_WORDS}))*)\\b`, "i");
const CLAIM_VERB = /\b(?:write|writes|wrote|written|writing|put|puts|putting|carry|carried|carrying)\b/gi;
const COLUMN_WORDS = "ten thousands|hundred thousands|millions|ones|tens|hundreds|thousands|tenths|hundredths|thousandths";
const CLAIM_PLACE = new RegExp(`\\b(in|into|under|at|on|for|to|from)\\s+(?:the\\s+)?(${COLUMN_WORDS})\\b`, "gi");
const CLAIM_COLUMN = new RegExp(`\\b(${COLUMN_WORDS})\\b`, "gi");
const BARE_COLUMN = new RegExp(`^\\s*(?:the\\s+)?(${COLUMN_WORDS})\\b`, "i");
const CLAIM_RELATION = new RegExp(`^(?:${CLAIM_PLACE.source}|${BARE_COLUMN.source}|(?:in|into|under|at|on|for|to|from)\\b)`, "i");
const CARRIED_REFERENCE = /\bthe\s+([^\s.,;!?]+(?:[ -][^\s.,;!?]+)??)\s+(?:that\s+)?(?:i|we)\s+$/i;
const CLAIM_END = /[.,;!?\n]|\b(?:and|then)\b/i;
export function claimPlaces(text: string) {
  const places = [...text.matchAll(CLAIM_PLACE)].map((m) => ({ prep: m[1].toLowerCase(), place: m[2].toLowerCase() }));
  const bare = BARE_COLUMN.exec(text);
  if (bare) places.unshift({ prep: "", place: bare[1].toLowerCase() });
  return places;
}
export interface ColumnClaim { index: number; carry: boolean; incoming: boolean; numberText: string; value: number | null; tail: string }

/** One shared reader for written digits, totals and carries. A numeric claim it cannot read stays uncertain. */
export function columnClaims(text: string): ColumnClaim[] {
  const verbs = [...text.matchAll(CLAIM_VERB)];
  return verbs.flatMap((verb, i) => {
    const before = text.slice(0, verb.index);
    const preceding = /^carried$/i.test(verb[0]) ? CARRIED_REFERENCE.exec(before) : null;
    const reference = preceding && CLAIM_NUMBER.exec(` ${preceding[1]}`)?.[0].trim() === preceding[1] ? preceding : null;
    const incoming = /^carried$/i.test(verb[0]) && (!!reference || /\bthe\s+$/i.test(before));
    let rest = (reference ? ` ${reference[1]}` : "") + text.slice(verb.index! + verb[0].length, verbs[i + 1]?.index);
    if (/\bwhere\s+$/i.test(before) && /^[\s?!.]*$/.test(rest)) return [];
    const joinedDigits = /\d(?:\.{2,}|…)\d/.test(rest);
    rest = rest.replace(/\.{2,}|…/g, " ");
    let continuation = false;
    const claims: ColumnClaim[] = [];
    while (rest.trim() || claims.length === 0) {
      // Read the number before cutting the clause, so punctuation inside it cannot hide its column.
      const match = CLAIM_NUMBER.exec(rest);
      const after = match ? rest.slice(match[0].length) : rest;
      const end = CLAIM_END.exec(after);
      const tail = end ? after.slice(0, end.index) : after;
      const remainder = end ? after.slice(end.index + end[0].length).replace(/^[\s.,;!?\n]+/, "") : "";
      const splitRelation = !!end && /^[.,;!?\n]$/.test(end[0]) && CLAIM_RELATION.test(remainder);
      if (continuation && /^\s*(?:i|we|add|added|subtract|subtracted|multiply|multiplied)\b/i.test(rest)) break;
      const expression = /^\s*(?:[+×−=]|\b(?:plus|minus|times|is|equals?|makes?)\b)/i.test(tail);
      if (continuation && expression) break; // The next arithmetic clause is not another written digit.
      const numbers = readNumbers(match ? match[1] : tail);
      const number = numbers.values[0];
      const value = match && !joinedDigits && !splitRelation && (!expression || incoming) && (!continuation || claimPlaces(tail).length > 0)
        && !numbers.unreadable && numbers.values.length === 1 && number?.type === "number" ? number.value : null;
      claims.push({ index: verb.index!, carry: /^(?:carry|carried|carrying)$/i.test(verb[0]), incoming, numberText: match?.[1] ?? "", value, tail });
      if (!end || end[0].toLowerCase() !== "and") break;
      rest = after.slice(end.index + end[0].length);
      continuation = true;
    }
    return claims;
  });
}

/** A written digit or carry has a role, even when its number occurs elsewhere in the question. */
export function checkColumnClaims(pkg: OperationPackage, step: WorkedStep, steps: WorkedStep[], active: WorkedStep, text: string): "right" | "wrong" | "unclear" {
  if (!("place" in step) || !("write" in step)) return "right";
  const kept = retainedText(text, readOptionsFor(pkg));
  const claims = columnClaims(kept);
  if (claims.some((claim) => claim.value === null)) return "unclear";
  const namedColumn = (place: string) => {
    if (place === step.place) return step;
    const columns = steps.filter((s) => "place" in s && "write" in s && s.place === place);
    return columns.length === 1 ? columns[0] : null;
  };
  for (const claim of claims) {
    const n = claim.value!;
    const { tail, carry } = claim;
    const places = claimPlaces(tail);
    if ([...tail.matchAll(CLAIM_COLUMN)].length !== places.length) return "unclear";
    if (!carry && (places.length > 1 || places.some((p) => p.prep === "from"))) return "unclear";
    // An unnamed claim follows the latest column total in this turn, or the checked column when no total was stated.
    // This keeps "7 plus 9 is 16, carry the ten, 2 plus 3 plus 1 is 6" tied to the ones carry during a tens check.
    let implicit = active;
    const before = kept.slice(0, claim.index);
    const equations = [...before.matchAll(/\b(?:is|are|equals?|make|makes|got)\s+(?:equal\s+to\s+)?([^.,;!?\n]+)/gi)];
    const result = equations.at(-1);
    if (result) {
      const total = valuesIn(result[1])[0];
      const matching = steps.filter((s) => "total" in s && "write" in s && total?.type === "number" && s.total === total.value);
      if (matching.length === 1) implicit = matching[0];
    }
    const column = places.length ? namedColumn(places[0].place) : implicit;
    if (!column || !("write" in column)) return "unclear";
    if (!carry) {
      // Recording an intermediate total on paper does not say it was written in a column's answer position.
      const recorded = places.length === 0 && /\bon\s+(?:my|the)\s+paper\b/i.test(tail)
        && steps.some((s) => "total" in s && s.total === n);
      // The existing regroup path explains this mistake and removes this column from done before any progress.
      const regroup = column.kind === "add-column" && n === column.total && writesTotal(kept, column);
      if (n !== column.write && !regroup && !recorded) return "wrong";
    } else {
      // "Carry the ten" names one ten. Check every named source and destination against its own field.
      const amount = /^ten$/i.test(claim.numberText) ? 1 : n;
      if (places.length) {
        for (const end of places) {
          if (!end.prep) return "unclear";
          const target = namedColumn(end.place);
          if (!target || !("carryOut" in target)) return "unclear";
          if (amount !== (end.prep === "from" ? target.carryOut : target.carryIn)) return "wrong";
        }
      } else if (!("carryOut" in column) || amount !== (claim.incoming ? column.carryIn : column.carryOut)) return "wrong";
    }
  }
  return "right";
}

/** The child plans to write (or wrote) a column's two-digit sum as one number ("I write 16 under the ones"). */
export function writesTotal(text: string, column: Extract<WorkedStep, { kind: "add-column" }>): boolean {
  const { total, place } = column;
  if (total < 10) return false;
  const committed = committedText(text).replace(/’/g, "'");
  for (const claim of columnClaims(committed)) {
    if (claim.carry || claim.value !== total) continue;
    const before = committed.slice(0, claim.index).split(/[.!?;\n]|\bbut\b/i).at(-1) ?? "";
    if (/\b(?:not|never|no|don't|dont|didn't|didnt|won't|wont|wouldn't|shouldn't|can't|cannot)\b/i.test(before)) continue;
    if (/\b(?:should|shall|can|could|would|may|might)\s+(?:i|we)\s*$/i.test(before) || /^[^.!;\n]*\?/.test(committed.slice(claim.index))) continue;
    if (claimPlaces(claim.tail).some((p) => p.place === place && p.prep !== "from")) return true;
  }
  return false;
}

/** A writing question needs an explanation, but proves no written or completed work. */
export function asksWriteTotal(text: string, column: Extract<WorkedStep, { kind: "add-column" }>): boolean {
  if (column.total < 10) return false;
  return text.replace(/’/g, "'").split(/[.!;\n]+/).some(sentence => sentence.includes("?") &&
    !/\b(?:not|no|never|don't|didn't|won't|can't|cannot)\b/i.test(sentence) &&
    columnClaims(sentence).some(claim => !claim.carry && claim.value === column.total));
}
