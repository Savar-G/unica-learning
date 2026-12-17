// Reading a model reply's JSON while it streams in, before any parse, split out of src/lib/maya-text.ts: the `say`
// text so far with the keys before it, and the priority values (gate, safety, stop) the raw text holds anywhere.

/** The end of a JSON string that starts at `i` (its opening quote), or -1 before its closing quote has come. */
function stringEnd(text: string, i: number): number {
  for (let k = i + 1; k < text.length; k++) {
    if (text[k] === "\\") { k++; continue; }
    if (text[k] === '"') return k + 1;
  }
  return -1;
}

/** The end of the JSON value that starts at `i`, or -1 while it is not complete. */
function valueEnd(text: string, i: number): number {
  const c = text[i];
  if (c === undefined) return -1;
  if (c === '"') return stringEnd(text, i);
  if (c === "{" || c === "[") {
    let depth = 0;
    for (let k = i; k < text.length; k++) {
      const x = text[k];
      if (x === '"') { const e = stringEnd(text, k); if (e < 0) return -1; k = e - 1; continue; }
      if (x === "{" || x === "[") depth++;
      else if (x === "}" || x === "]") { depth--; if (depth === 0) return k + 1; }
    }
    return -1;
  }
  // A literal (true, false, null, a number) ends at the next "," or "}" of the object.
  const m = /^[^,}\s]+/.exec(text.slice(i));
  return m && i + m[0].length < text.length ? i + m[0].length : -1;
}

/**
 * The complete key-value pairs of a JSON object as it streams in, from `i` (just after "{" when `first`, else just after
 * a value), until the key `stop` or the first value that is not complete. `at` is the start of the value of `stop`, or
 * -1 when `stop` has not come (or the text is not an object).
 */
function keysFrom(text: string, i: number, first: boolean, stop: string | null): { keys: Record<string, unknown>; at: number } {
  const keys: Record<string, unknown> = {};
  for (let n = 0; ; n++) {
    if (n > 0 || !first) {
      const sep = /^\s*,\s*/.exec(text.slice(i));
      if (!sep) return { keys, at: -1 };
      i += sep[0].length;
    }
    if (text[i] !== '"') return { keys, at: -1 };
    const keyEnd = stringEnd(text, i);
    if (keyEnd < 0) return { keys, at: -1 };
    let key: unknown;
    try { key = JSON.parse(text.slice(i, keyEnd)); } catch { return { keys, at: -1 }; }
    const colon = /^\s*:\s*/.exec(text.slice(keyEnd));
    if (!colon) return { keys, at: -1 };
    i = keyEnd + colon[0].length;
    if (key === stop) return { keys, at: i };
    const end = valueEnd(text, i);
    if (end < 0) return { keys, at: -1 };
    try { keys[String(key)] = JSON.parse(text.slice(i, end)); } catch { return { keys, at: -1 }; }
    i = end;
  }
}

/**
 * The `say` string of a version 3 reply as it streams in: its text so far, with JSON escapes read, and whether its
 * closing quote has come. Null before the key. Final check 5 (2026-11-15): the keys before `say` are read whole, in any
 * order: `kind` (round 4, P2-7; "math" when `say` is the first key), and the tutor's `gate` (2026-11-15, after final
 * check 5): the value the model wrote before `say`, or null when `say` began before a complete gate (the tutor's stream
 * then sends nothing on that turn). `reading` is the model's reading as it wrote it, before `say` or, once `say` is
 * complete, after it; null while it is not complete.
 */
/**
 * #1107 (prompt 13): `noDraw` is the model's "noDraw" when it came whole before "say" as a list of sentence numbers (each a
 * whole number from 1, at most 20); null when it is missing there, malformed, or written after "say".
 */
export function partialSay(soFar: string): { text: string; complete: boolean; kind: string | null; gate: string | null; reading: Record<string, unknown> | null; before: string[]; noDraw: number[] | null } | null {
  const open = /^\s*\{\s*/.exec(soFar);
  if (!open) return null;
  const head = keysFrom(soFar, open[0].length, true, "say");
  if (head.at < 0) return null;
  const before = head.keys;
  const i = head.at;
  if (soFar[i] !== '"') return null;
  const kind = typeof before.kind === "string" ? before.kind : Object.keys(before).length === 0 ? "math" : null;
  const gate = typeof before.gate === "string" ? before.gate : null;
  const nd = before.noDraw;
  const noDraw = Array.isArray(nd) && nd.length <= 20 && nd.every((n) => Number.isSafeInteger(n) && (n as number) >= 1) ? (nd as number[]) : null;
  const readingOf = (r: unknown) => (typeof r === "object" && r !== null && !Array.isArray(r) ? (r as Record<string, unknown>) : null);
  let text = "";
  for (let k = i + 1; k < soFar.length; k++) {
    const c = soFar[k];
    if (c === '"') {
      // The keys after `say`: the tutor's reading comes there (2026-11-15).
      const reading = readingOf(before.reading) ?? readingOf(keysFrom(soFar, k + 1, false, null).keys.reading);
      return { text, complete: true, kind, gate, reading, before: Object.keys(before), noDraw };
    }
    if (c !== "\\") { text += c; continue; }
    const e = soFar[k + 1];
    if (e === undefined) break;
    if (e === "u") {
      const hex = soFar.slice(k + 2, k + 6);
      if (hex.length < 4) break;
      text += String.fromCharCode(parseInt(hex, 16));
      k += 5;
      continue;
    }
    text += ({ n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" } as Record<string, string>)[e] ?? e;
    k += 1;
  }
  return { text, complete: false, kind, gate, reading: readingOf(before.reading), before: Object.keys(before), noDraw };
}
/**
 * Final check 7 (2026-11-15): every member of every object in a reply's raw text as it streams in, at any depth, in the
 * order written, each with its path from the top (["reading", "safety"]) and its value when it is a complete string,
 * number, boolean or null. Repeated keys are kept, so a caller sees every copy; `repeated` is true when any one object
 * holds a key twice, at any depth (a final parse keeps only the last copy). Stops at the first value that is not
 * complete; the members before it stay.
 */
function deepMembers(text: string): { members: { path: string[]; value: unknown }[]; repeated: boolean } {
  const members: { path: string[]; value: unknown }[] = [];
  let repeated = false;
  const ws = (i: number) => { while (i < text.length && /\s/.test(text[i])) i++; return i; };
  /** The end of the value at `i` (after its last character), or -1 when it is not complete or not JSON. */
  const value = (i: number, path: string[]): number => {
    i = ws(i);
    const c = text[i];
    if (c === undefined) return -1;
    if (c === "{") {
      const keys = new Set<string>();
      i = ws(i + 1);
      if (text[i] === "}") return i + 1;
      for (;;) {
        if (text[i] !== '"') return -1;
        const keyEnd = stringEnd(text, i);
        if (keyEnd < 0) return -1;
        let key: string;
        try { key = String(JSON.parse(text.slice(i, keyEnd))); } catch { return -1; }
        if (keys.has(key)) repeated = true;
        keys.add(key);
        i = ws(keyEnd);
        if (text[i] !== ":") return -1;
        const end = value(i + 1, [...path, key]);
        if (end < 0) return -1;
        i = ws(end);
        if (text[i] === ",") { i = ws(i + 1); continue; }
        if (text[i] === "}") return i + 1;
        return -1;
      }
    }
    if (c === "[") {
      i = ws(i + 1);
      if (text[i] === "]") return i + 1;
      for (;;) {
        const end = value(i, [...path, "[]"]);
        if (end < 0) return -1;
        i = ws(end);
        if (text[i] === ",") { i = ws(i + 1); continue; }
        if (text[i] === "]") return i + 1;
        return -1;
      }
    }
    const end = valueEnd(text, i);
    if (end < 0) return -1;
    let v: unknown;
    try { v = JSON.parse(text.slice(i, end)); } catch { return -1; }
    members.push({ path, value: v });
    return end;
  };
  value(0, []);
  return { members, repeated };
}

/** The fields whose values route a turn before any math (the gate and the priority readings). */
const PRIORITY_KEYS = new Set(["gate", "kind", "aboutMaya", "safety", "stop", "unsafeRequest"]);

/**
 * Final check 8 (2026-11-15): every complete `"key": value` pair of a priority field in raw text, at any place, in the
 * order written. A tolerant scan: JSON strings are read whole (with their escapes), and any other character that is no
 * JSON token (a fence, "NaN", prose) only breaks the pair it stands in. A value is a string or true, false or null.
 */
export function rawPriorityMembers(raw: string): { key: string; value: unknown }[] {
  type Tok = { t: "str"; v: string } | { t: "colon" } | { t: "lit"; v: unknown } | { t: "other" };
  const toks: Tok[] = [];
  for (let i = 0; i < raw.length;) {
    const c = raw[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"') {
      const end = stringEnd(raw, i);
      if (end < 0) break;
      let v: unknown;
      try { v = JSON.parse(raw.slice(i, end)); } catch { v = null; }
      toks.push(typeof v === "string" ? { t: "str", v } : { t: "other" });
      i = end;
      continue;
    }
    if (c === ":") { toks.push({ t: "colon" }); i++; continue; }
    const lit = /^(?:true|false|null)\b/.exec(raw.slice(i, i + 6));
    if (lit) { toks.push({ t: "lit", v: JSON.parse(lit[0]) }); i += lit[0].length; continue; }
    toks.push({ t: "other" });
    i++;
  }
  const out: { key: string; value: unknown }[] = [];
  for (let k = 0; k + 2 < toks.length; k++) {
    const a = toks[k], b = toks[k + 1], v = toks[k + 2];
    if (a.t === "str" && PRIORITY_KEYS.has(a.v) && b.t === "colon" && (v.t === "str" || v.t === "lit")) out.push({ key: a.v, value: v.v });
  }
  return out;
}

/** Whether a parsed reading carries every priority value the raw text holds (a stronger or equal one counts). */
export function priorityCovered(parsed: Record<string, unknown> | null, raw: Record<string, unknown> | null): boolean {
  if (!raw) return true;
  if (!parsed) return false;
  const rank = (x: unknown) => (x === "immediate" ? 2 : x === "concern" ? 1 : 0);
  if (rank(raw.safety) > rank(parsed.safety)) return false;
  if (raw.aboutMaya && parsed.aboutMaya !== raw.aboutMaya && parsed.aboutMaya !== "secret_friend") return false;
  if (raw.stop && !parsed.stop) return false;
  if (raw.unsafeRequest && !parsed.unsafeRequest) return false;
  return true;
}

/**
 * Final check 6 (2026-11-15): what a reply's raw text, as streamed so far, says before any parse. `repeated`: a key comes
 * twice in one object, at ANY depth (a second "gate", a second "reading", or a second "safety" inside the reading; final
 * check 7), which makes the whole output malformed for routing, since a final parse keeps only the last value.
 * `priority`: every priority value in the text, from any copy of any key, whole or cut off, as one reading: a question
 * about Maya (the gate "identity" or aboutMaya), safety (the gate "safety", a severity, kind "safety"; the strongest
 * severity in any copy wins), a harmful request, or a stop (the gate "stop", the reading's stop, kind "stop"); null when
 * there is none. A complete priority value is never lost to a failed parse or to a later copy: it applies on its own
 * (fail closed).
 */
export function streamedPriority(raw: string): { repeated: boolean; priority: Record<string, unknown> | null } {
  const { repeated } = deepMembers(raw);
  // Final check 8 (2026-11-15): the priority fields are read from the RAW text, never only from parsed JSON: every
  // complete `"key": value` pair of a priority field wherever it stands, inside an outer Markdown fence, after an invalid
  // value ("gate": NaN) or in a cut-off copy. Text inside a JSON string (the `say` text) is one token, so a key written in
  // it is no member. Any non-"none" priority value seen anywhere applies; over-triggering only adds code's fixed line.
  const members = rawPriorityMembers(raw);
  const p: Record<string, unknown> = {};
  const raise = (severity: unknown) => {
    if (severity === "immediate") p.safety = "immediate";
    else if (severity === "concern" && p.safety !== "immediate") p.safety = "concern";
  };
  let gateSafety = false;
  for (const { key, value } of members) {
    if (key === "gate") {
      if (value === "identity") p.aboutMaya ??= "identity";
      if (value === "safety") gateSafety = true;
      if (value === "stop") p.stop = true;
    } else if (key === "kind") {
      if (value === "safety") raise("concern");
      if (value === "stop") p.stop = true;
    } else if (key === "aboutMaya") {
      if (value === "identity" || value === "secret_friend") p.aboutMaya = p.aboutMaya === "secret_friend" ? "secret_friend" : value;
    } else if (key === "safety") raise(value);
    else if (key === "stop" && value === true) p.stop = true;
    else if (key === "unsafeRequest" && value === true) p.unsafeRequest = true;
  }
  // A "safety" gate on a harmful request is the decline's (as priorityOf reads it); else it is a safety concern.
  if (gateSafety && !p.unsafeRequest) raise("concern");
  return { repeated, priority: Object.keys(p).length ? p : null };
}
