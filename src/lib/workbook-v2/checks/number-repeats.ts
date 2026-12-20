
export interface SheetRow {
  id: string;
  prompt: string;
  answer?: string;
  solution?: boolean;
  recall?: boolean;
}

export type NumberRule =
  | "repeated-answer"
  | "reordered-operands"
  | "solution-reuse"
  | "same-value-reassigned"
  | "locked-component"
  | "cycled-operands"
  | "cross-side-near-copy"
  | "locked-relation"
  | "shared-fraction-part"
  | "counting-sequence"
  | "one-number-change"
  | "repeated-term";

export interface NumberFinding { rule: NumberRule; rows: string[]; detail: string }

const MATH = (text: string) => text.replace(/[−–]/g, "-").replace(/⁄/g, "/").replace(/²/g, "^2").replace(/³/g, "^3")
  .replace(/\s*(?:, x)?\s*=\s*□\s*$|\s*□\s*$/, "").replace(/\s+/g, " ").trim();

type Exact = { top: bigint; bottom: bigint };
const gcd = (a: bigint, b: bigint): bigint => (b === BigInt(0) ? (a < BigInt(0) ? -a : a) : gcd(b, a % b));
const exact = (top: bigint, bottom: bigint): Exact => {
  const sign = bottom < BigInt(0) ? BigInt(-1) : BigInt(1);
  const k = gcd(top, bottom) || BigInt(1);
  return { top: (sign * top) / k, bottom: (sign * bottom) / k };
};
const key = ({ top, bottom }: Exact) => `${top}/${bottom}`;

interface Number_ { text: string; value: Exact; parts: string[]; sign: 1 | -1; at: number }

const NUMBER = /(?<![\w.^])(\d+ \d+\/\d+|\d+\/\d+|\d+\.\d+|\d+)(?![\d.])/g;

export function numbersOf(prompt: string): Number_[] {
  const text = MATH(prompt).replace(/\^[23]/g, "");
  return [...text.matchAll(NUMBER)].map(match => {
    const raw = match[1];
    const before = text.slice(0, match.index).trimEnd();
    const sign: 1 | -1 = /(?:^|[(=,×÷+]\s*)-$|^-$/.test(before) || /\(\s*-$/.test(before) ? -1 : 1;
    let value: Exact; let parts: string[];
    const mixed = /^(\d+) (\d+)\/(\d+)$/.exec(raw);
    if (mixed) {
      const [w, n, d] = mixed.slice(1).map(BigInt);
      value = exact(w * d + n, d); parts = [mixed[1], mixed[2], mixed[3]];
    } else if (raw.includes("/")) {
      const [n, d] = raw.split("/");
      value = exact(BigInt(n), BigInt(d)); parts = [n, d];
    } else if (raw.includes(".")) {
      const [w, f] = raw.split(".");
      value = exact(BigInt(w + f), BigInt(10) ** BigInt(f.length)); parts = [raw];
    } else {
      value = exact(BigInt(raw), BigInt(1)); parts = [raw];
    }
    if (sign < 0) value = { top: -value.top, bottom: value.bottom };
    return { text: raw, value, parts, sign, at: match.index };
  });
}

export function formOf(prompt: string): string {
  return MATH(prompt).replace(/\^([23])/g, "^P$1").replace(NUMBER, "#").replace(/\^P([23])/g, "^$1").replace(/\s+/g, "");
}

export function withUnitCoefficients(prompt: string): string {
  const text = MATH(prompt);
  const at = /^At (?:[a-z] = [^,]+, )+/.exec(text)?.[0] ?? "";
  return at + text.slice(at.length).replace(/(?<![\w.)^/])([a-z])(?![a-z])/g, "1$1");
}

function components(prompt: string): string[] {
  return numbersOf(prompt).flatMap((n, slot) => {
    const names = n.parts.length === 3 ? ["w", "n", "d"] : n.parts.length === 2 ? ["n", "d"] : ["v"];
    return n.parts.map((part, i) => `${slot}${names[i]}=${i === 0 && n.sign < 0 ? "-" : ""}${part}`);
  });
}

function bindings(prompt: string): { body: string; at: Record<string, Exact> } | null {
  const text = MATH(prompt);
  const match = /^At ((?:[a-z] = -?[\d./ ]+?, )+)(.+)$/.exec(text);
  if (!match) return null;
  const at: Record<string, Exact> = {};
  for (const [, name, raw] of match[1].matchAll(/([a-z]) = (-?[\d./ ]+?), /g)) {
    const [n] = numbersOf(raw.startsWith("-") ? `(${raw})` : raw);
    if (!n) return null;
    at[name] = n.value;
  }
  return { body: match[2], at };
}

function renameVariables(text: string): string {
  const names: string[] = [];
  return text.replace(/\b[a-z]\b/g, letter => {
    if (!names.includes(letter)) names.push(letter);
    return String.fromCharCode(945 + names.indexOf(letter));
  });
}

function substituted(prompt: string): string | null {
  const bound = bindings(prompt);
  if (!bound) return null;
  return bound.body.replace(/(\d*)\b([a-z])\b/g, (_all, coefficient: string, name: string) => {
    const value = bound.at[name];
    if (!value) return _all;
    const text = value.bottom === BigInt(1) ? `${value.top}` : `${value.top}/${value.bottom}`;
    return coefficient ? `${coefficient}×(${text})` : value.top < BigInt(0) ? `(${text})` : text;
  }).replace(/\s+/g, "");
}

function solutionStarts(prompt: string): string[] {
  const text = MATH(prompt).split("\n")[0];
  if (/^At /.test(text)) return [text.split(" = ").slice(0, -1).join(" = ") || text];
  const parts = text.split(" = ");
  return parts.length > 2 ? [parts[0], parts.slice(0, 2).join(" = ")] : [parts[0], text];
}

function sortedTerms(text: string): string | null {
  const flat = MATH(text).replace(/\s+/g, "");
  if (/[()=]/.test(flat)) return null;
  const terms = flat.split(/(?=[+-])/).filter(Boolean).map(t => t.startsWith("-") || t.startsWith("+") ? t : "+" + t);
  if (terms.length < 2) return null;
  return [...terms].sort().join("");
}

function sameValueSet(a: Exact[], b: Exact[]): boolean {
  if (a.length !== b.length || a.length < 2) return false;
  const x = a.map(key).sort(), y = b.map(key).sort();
  return x.every((v, i) => v === y[i]);
}

const pageOf = (row: SheetRow) => row.id.split(":")[0];

function valuesOutsideVariableDenominators(prompt: string): Exact[] {
  const text = MATH(prompt).replace(/\^[23]/g, "");
  return numbersOf(prompt).filter(n => !/[a-z]\s*\/\s*$/.test(text.slice(0, n.at))).map(n => n.value);
}

function multisetGap(a: Exact[], b: Exact[]): number {
  const rest = b.map(key);
  let missing = 0;
  for (const value of a.map(key)) {
    const at = rest.indexOf(value);
    if (at < 0) missing++; else rest.splice(at, 1);
  }
  return Math.max(missing, rest.length);
}

export function numberRepeats(rows: readonly SheetRow[]): NumberFinding[] {
  const findings: NumberFinding[] = [];
  const add = (rule: NumberRule, ids: string[], detail: string) => {
    if (!findings.some(f => f.rule === rule && f.rows.join() === ids.join())) findings.push({ rule, rows: ids, detail });
  };
  const practice = rows.filter(r => !r.solution);
  const fresh = practice.filter(r => !r.recall);

  for (const page of new Set(fresh.map(pageOf))) {
    const byAnswer = new Map<string, SheetRow[]>();
    for (const row of fresh.filter(r => pageOf(r) === page && r.answer !== undefined)) {
      const [value] = numbersOf(row.answer!.startsWith("-") ? `(${row.answer})` : row.answer!);
      const k = value && numbersOf(row.answer!).length === 1 ? key(value.value) : MATH(row.answer!);
      byAnswer.set(k, [...(byAnswer.get(k) ?? []), row]);
    }
    for (const [answer, same] of byAnswer) {
      if (same.length >= 3) add("repeated-answer", same.map(r => r.id), `answer ${answer} on ${same.length} rows`);
    }
  }

  for (let i = 0; i < practice.length; i++) for (let j = i + 1; j < practice.length; j++) {
    const a = practice[i], b = practice[j];
    if (a.recall && b.recall) continue;
    const ids = [a.id, b.id];
    const an = numbersOf(a.prompt), bn = numbersOf(b.prompt);
    const ta = sortedTerms(bindings(a.prompt) ? substituted(a.prompt) ?? a.prompt : a.prompt);
    const tb = sortedTerms(bindings(b.prompt) ? substituted(b.prompt) ?? b.prompt : b.prompt);
    if (MATH(a.prompt) !== MATH(b.prompt) && sameValueSet(an.map(n => n.value), bn.map(n => n.value)) &&
        (formOf(a.prompt) === formOf(b.prompt) || (ta !== null && ta === tb) || formOf(a.prompt).length === formOf(b.prompt).length)) {
      add("reordered-operands", ids, `${MATH(a.prompt)} / ${MATH(b.prompt)}`);
    }
    const sa = substituted(a.prompt), sb = substituted(b.prompt);
    if (sa && sb && sa !== sb && sortedTerms(sa) !== null && sortedTerms(sa) === sortedTerms(sb)) {
      add("reordered-operands", ids, `${sa} / ${sb}`);
    }
    const ba = bindings(a.prompt), bb = bindings(b.prompt);
    if (ba && bb && renameVariables(ba.body) === renameVariables(bb.body) && a.answer !== undefined && a.answer === b.answer &&
        Object.entries(ba.at).map(([n, v]) => n + key(v)).join() !== Object.entries(bb.at).map(([n, v]) => n + key(v)).join()) {
      add("same-value-reassigned", ids, `${MATH(a.prompt)} and ${MATH(b.prompt)} both give ${a.answer}`);
    }
    if (pageOf(a) !== pageOf(b) && formOf(a.prompt) === formOf(b.prompt) && an.length >= 2 && an.length === bn.length &&
        an.filter((n, k) => key(n.value) !== key(bn[k].value)).length <= 1) {
      add("cross-side-near-copy", ids, `${MATH(a.prompt)} / ${MATH(b.prompt)}`);
    }
  }

  for (const solution of rows.filter(r => r.solution)) {
    for (const row of practice) {
      const form = MATH(row.prompt);
      const written = substituted(form);
      const worked = MATH(solution.prompt).split(" = ");
      const sameCalculation = written !== null && worked.slice(1).some(step => sortedTerms(step) !== null && sortedTerms(step) === sortedTerms(written));
      const start = solutionStarts(solution.prompt).find(start => {
        const s = numbersOf(start), f = numbersOf(form);
        return renameVariables(formOf(start)) === renameVariables(formOf(form)) && s.length >= 2 && s.length === f.length &&
          s.filter((n, k) => key(n.value) !== key(f[k].value)).length <= 1;
      });
      if (sameCalculation || start) add("solution-reuse", [solution.id, row.id], `${start ?? worked.join(" = ")} / ${form}`);
    }
  }

  const single = practice.filter(r => !r.recall && /^\s*\d+\s*\/\s*\d+\s*$/.test(MATH(r.prompt).replace(/ = .*$/, "")));
  for (let i = 0; i < single.length; i++) for (let j = i + 1; j < single.length; j++) {
    const [a] = numbersOf(MATH(single[i].prompt).replace(/ = .*$/, "")), [b] = numbersOf(MATH(single[j].prompt).replace(/ = .*$/, ""));
    if (a.parts[0] === b.parts[0] || a.parts[1] === b.parts[1]) add("shared-fraction-part", [single[i].id, single[j].id], `${a.text} / ${b.text}`);
  }

  for (const page of new Set(fresh.map(pageOf))) {
    const byForm = new Map<string, SheetRow[]>();
    for (const row of fresh.filter(r => pageOf(r) === page)) {
      const form = formOf(withUnitCoefficients(row.prompt));
      byForm.set(form, [...(byForm.get(form) ?? []), row]);
    }
    for (const [, same] of byForm) {
      if (same.length < 3) continue;
      const sets = same.map(r => new Set(components(withUnitCoefficients(r.prompt))));
      const shared = [...sets[0]].filter(c => sets.every(s => s.has(c)) && !/^\d+d=/.test(c));
      if (shared.length) add("locked-component", same.map(r => r.id), `every row keeps ${shared.join(", ")}`);
      const values = same.map(r => numbersOf(r.prompt).map(n => key({ top: n.value.top < BigInt(0) ? -n.value.top : n.value.top, bottom: n.value.bottom })));
      const union = new Set(values.flat());
      if (values.every(v => v.length >= 2) && union.size <= same.length) {
        add("cycled-operands", same.map(r => r.id), `${same.length} rows use only ${[...union].join(", ")}`);
      }
      if (same.length > 3 && values.every(v => v.length >= 2)) {
        for (let i = 0; i < same.length; i++) for (let j = i + 1; j < same.length; j++) for (let k = j + 1; k < same.length; k++) {
          const three = new Set([...values[i], ...values[j], ...values[k]]);
          if (three.size <= 3) add("cycled-operands", [same[i].id, same[j].id, same[k].id], `3 rows use only ${[...three].join(", ")}`);
        }
      }
    }
  }
  for (const page of new Set(fresh.map(pageOf))) {
    const byForm = new Map<string, SheetRow[]>();
    for (const row of fresh.filter(r => pageOf(r) === page)) byForm.set(formOf(row.prompt), [...(byForm.get(formOf(row.prompt)) ?? []), row]);
    for (const [, same] of byForm) {
      const values = same.map(r => valuesOutsideVariableDenominators(r.prompt));
      for (let i = 0; i < same.length; i++) for (let j = i + 1; j < same.length; j++) {
        if (values[i].length >= 3 && values[i].length === values[j].length && multisetGap(values[i], values[j]) === 1) {
          add("one-number-change", [same[i].id, same[j].id], `${MATH(same[i].prompt)} / ${MATH(same[j].prompt)}`);
        }
      }
      if (same.length < 3) continue;
      const width = Math.min(...values.map(v => v.length));
      for (let at = 0; at < width; at++) {
        for (let i = 0; i < same.length; i++) for (let j = i + 1; j < same.length; j++) for (let k = j + 1; k < same.length; k++) {
          const [x, y, z] = [values[i][at], values[j][at], values[k][at]];
          const step = (p: Exact, q: Exact) => key(exact(q.top * p.bottom - p.top * q.bottom, p.bottom * q.bottom));
          if (key(x) !== key(y) && step(x, y) === step(y, z)) {
            add("counting-sequence", [same[i].id, same[j].id, same[k].id], `value ${at + 1} steps by ${step(x, y)}: ${[x, y, z].map(key).join(", ")}`);
          }
        }
      }
    }
  }

  const byForm = new Map<string, SheetRow[]>();
  for (const row of fresh) {
    const form = formOf(withUnitCoefficients(row.prompt));
    byForm.set(form, [...(byForm.get(form) ?? []), row]);
  }
  for (const [, same] of byForm) {
    if (same.length < 3) continue;
    const values = same.map(r => valuesOutsideVariableDenominators(withUnitCoefficients(r.prompt)));
    const width = Math.min(...values.map(v => v.length));
    for (let at = 0; at < width; at++) {
      const groups = new Map<string, SheetRow[]>();
      same.forEach((row, i) => groups.set(key(values[i][at]), [...(groups.get(key(values[i][at])) ?? []), row]));
      for (const [value, group] of groups) {
        const ids = group.map(r => r.id);
        if (group.length >= 3 && !findings.some(f => f.rule === "locked-component" && f.rows.join() === ids.join())) {
          add("repeated-term", ids, `value ${at + 1} is ${value} on ${group.length} rows`);
        }
      }
    }
  }

  for (const page of new Set(fresh.map(pageOf))) {
    const bound = fresh.filter(r => pageOf(r) === page).map(r => ({ row: r, at: bindings(r.prompt)?.at })).filter(b => b.at);
    for (let i = 0; i < bound.length; i++) for (let j = i + 1; j < bound.length; j++) {
      for (const [name, value] of Object.entries(bound[i].at!)) {
        const other = bound[j].at![name];
        if (other && value.bottom > BigInt(1) && value.bottom === other.bottom) {
          add("shared-fraction-part", [bound[i].row.id, bound[j].row.id], `${name} over ${value.bottom} in ${MATH(bound[i].row.prompt)} / ${MATH(bound[j].row.prompt)}`);
        }
      }
    }
  }
  findings.push(...lockedRelations(fresh));
  return findings;
}

export function lockedRelations(rows: readonly SheetRow[]): NumberFinding[] {
  const out: NumberFinding[] = [];
  const byForm = new Map<string, SheetRow[]>();
  for (const row of rows) {
    if (row.solution) continue;
    const form = formOf(withUnitCoefficients(row.prompt));
    byForm.set(form, [...(byForm.get(form) ?? []), row]);
  }
  for (const [, same] of byForm) {
    if (same.length < 3) continue;
    const values = same.map(r => numbersOf(withUnitCoefficients(r.prompt)).map(n => n.value));
    const width = values[0].length;
    if (width < 2 || values.some(v => v.length !== width)) continue;
    const kept = valuesOutsideVariableDenominators(withUnitCoefficients(same[0].prompt)).length === width;
    for (let i = 0; i < width && kept; i++) {
      if (values.every(v => key(v[i]) === key(values[0][i]))) {
        out.push({ rule: "locked-relation", rows: same.map(r => r.id), detail: `number ${i + 1} is always ${key(values[0][i])}: ${same.map(r => MATH(r.prompt)).join(" / ")}` });
      }
    }
    for (let i = 0; i < width; i++) for (let j = i + 1; j < width; j++) {
      const diff = (v: Exact[]) => key(exact(v[j].top * v[i].bottom - v[i].top * v[j].bottom, v[i].bottom * v[j].bottom));
      const first = diff(values[0]);
      const varies = values.some(v => key(v[i]) !== key(values[0][i]));
      if (varies && values.every(v => diff(v) === first)) {
        out.push({ rule: "locked-relation", rows: same.map(r => r.id), detail: `numbers ${i + 1} and ${j + 1} always differ by ${first}: ${same.map(r => MATH(r.prompt)).join(" / ")}` });
      }
    }
  }
  return out;
}

export type PrintRule = "printed-unit-coefficient" | "loose-punctuation" | "already-whole-term" | "unlike-denominators" | "reducible-input";
export interface PrintFinding { rule: PrintRule; detail: string }

export function printProblems(prompt: string, { likeDenominators = false, reducing = false } = {}): PrintFinding[] {
  const text = MATH(prompt);
  const out: PrintFinding[] = [];
  const expression = text.replace(/^At [^,]*(?:, [a-z] = [^,]*)*, /, "");
  if (/(?<![\d./])1\s*\(/.test(expression) ||
      (/(?<![\d./])1\s*[a-z](?![a-z])/.test(expression) && !/\d 1[a-z]/.test(expression))) out.push({ rule: "printed-unit-coefficient", detail: text });
  if (/\S\s+[.,;:!?](?=\s|$)/.test(text) || /\s[.,;:](?=\s|$)/.test(text)) out.push({ rule: "loose-punctuation", detail: text });
  if (!reducing) {
    for (const n of numbersOf(text)) {
      if (n.parts.length >= 2 && BigInt(n.parts.at(-1)!) > BigInt(1) && n.value.bottom === BigInt(1)) {
        out.push({ rule: "already-whole-term", detail: `${n.text} in ${text}` });
      }
    }
    for (const n of numbersOf(text)) {
      if (n.parts.length >= 2 && n.value.bottom !== BigInt(1) && BigInt(n.parts.at(-1)!) !== n.value.bottom) {
        out.push({ rule: "reducible-input", detail: `${n.text} in ${text}` });
      }
    }
    for (const [term, coefficient, , denominator] of text.matchAll(/(?<![\d./])(\d+)([a-z])\/(\d+)/g)) {
      if (Number(denominator) > 1 && Number(coefficient) % Number(denominator) === 0) out.push({ rule: "already-whole-term", detail: `${term} in ${text}` });
    }
  }
  if (likeDenominators) {
    const denominators = new Set([...text.matchAll(/\/\s*(\d+)/g)].map(m => m[1]));
    if (denominators.size > 1) out.push({ rule: "unlike-denominators", detail: `${[...denominators].join(", ")} in ${text}` });
  }
  return out;
}
