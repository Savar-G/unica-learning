import { answer, counts, diagnose, type Lesson } from "./lesson";

const units =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
const tens = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
function number(value: string) {
  if (/^\d{1,2}$/.test(value)) return Number(value);
  if (units.includes(value)) return units.indexOf(value);
  const [decade, unit, extra] = value.split(" ");
  const digit = unit === undefined ? 0 : units.indexOf(unit);
  if (!tens.includes(decade) || extra || digit < 0 || digit > 9 || (unit && digit === 0)) return;
  return (tens.indexOf(decade) + 2) * 10 + digit;
}

export const spell = (n: number) =>
  n < 20 ? units[n] : [tens[Math.floor(n / 10) - 2], n % 10 ? units[n % 10] : ""].join(" ").trim();

const claim = /^(?:i got|i get|i meant|i mean|it's|it is|the answer is|my answer is|that's|that is|that makes) /;
const amount =
  "((?:" + tens.join("|") + ")(?: (?:" + units.slice(1, 10).join("|") + "))?|" + units.join("|") + "|\\d{1,2})";
const fact = new RegExp(
  "\\b" + amount + " ?(minus|take away|plus|and|[-−+]) ?" + amount + " ?(?:is|was|makes|equals|gives|leaves|=) ?" + amount + "\\b",
  "g",
);

const stated = new RegExp("(?:\\b(?:is|was|makes|gives|leaves|got|get|equals)|'s|=) ?" + amount + "\\b");

function finalClaim(text: string) {
  if (/\?$|\b(?:maybe|probably|guess\w*|not sure|unsure)\b/.test(text)) return;
  for (const [, a, operator, b, c] of text.matchAll(fact)) {
    const [left, right, result] = [number(a)!, number(b)!, number(c)!];
    if (left + (["plus", "and", "+"].includes(operator) ? right : -right) !== result) return;
  }
  const parts = text.split(/\b(?:wait|sorry|actually|i mean|i meant|no)\b/);
  const sentences = parts
    .at(-1)!
    .split(/[.!?]+(?:\s+|$)/)
    .map((part) => part.trim())
    .filter(Boolean);
  const concluded = /^(?:(?:oh|um|uh) )*so /.test(sentences.at(-1) ?? "");
  const settled = sentences.map((part) => part.replace(/^(?:(?:oh|um|uh|so) )+/, "")).filter(Boolean);
  const last = settled.pop();
  if (!last || stated.test(settled.join(". ").replace(fact, ""))) return;
  const corrected = !settled.length && /\b(?:i got|i get|it's|it is|answer is)\b/.test(parts.slice(0, -1).join(" "));
  if (claim.test(last) || corrected || concluded) return number(last.replace(claim, ""));
}

export function doubts(transcript: string, result: number) {
  const text = transcript.toLowerCase().replace(/’/g, "'").replace(/([a-z])-([a-z])/g, "$1 $2");
  if (
    /\b(?:not sure|unsure|mistake|guess(?:ed|ing)|just guess|change my|(?:i'm|i was|that's|it's|i got it) wrong)\b/.test(text)
  )
    return true;
  return (
    /\b(?:wait|actually|maybe|meant|no)\b/.test(text) &&
    [...text.matchAll(new RegExp("\\b" + amount + "\\b", "g"))].some(([, n]) => number(n) !== result)
  );
}

const moveOn = new RegExp(
  "^(?:(?:yes|yeah|yep|sure|okay|ok) )?(?:please )?" +
    "(?:(?:(?:can|could|may) (?:we|i|you)|let's|let us|(?:i|we) (?:want|wanna|would like)(?: to)?|i'd like(?: to)?)(?: please)?(?: (?:do|try|have|get|see|go to|move on to|give me))? |give me |do |try )?" +
    "(?:(?:another|a new|a different|a harder|an easier|one more|the next|next)(?: (?:one|problem|question))|another|one more)" +
    "(?: now)?(?: please)?(?: (?:like |maybe )?(?:a |an )?(?:harder|easier|different|new)(?: (?:one|problem|question))?)?$",
);
const tidy = (transcript: string) =>
  transcript
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/([a-z])[-‐‑]([a-z])/g, "$1 $2")
    .replace(/[,…]/g, " ")
    .trim()
    .replace(/^[.!]+|[.!]+$/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(?:(?:oh+|uh+|um+|ah+|hmm+|well|okay|so|actually)[.!]* )+/, "");
export const asksToMoveOn = (transcript: string) => moveOn.test(tidy(transcript).replace(/\?$/, ""));
export const states = (words: string, n: number) =>
  new RegExp("\\b(?:" + n + "|" + spell(n) + ")\\b(?! (?:hundred|" + units.slice(1, 10).join("|") + ")\\b)").test(
    words.toLowerCase().replace(/([a-z])[-‐‑]([a-z])/g, "$1 $2"),
  );

export function interpret(s: Lesson, transcript: string) {
  const text = tidy(transcript);
  const offered = s.solved || s.spoken !== undefined;
  if (offered && asksToMoveOn(transcript)) return "next";
  const reply = text.replace(/[.!]/g, "");
  if (
    offered &&
    /^(?:(?:no|nope|nah|no thanks|no thank you)(?: (?:i'm|i am) (?:good|done|fine|finished))?|(?:(?:i'm|i am) (?:done|good|finished|tired))|(?:no )?(?:maybe later|not (?:right )?now|not yet)|(?:no )?i (?:don't|do not) want to(?: explain)?)(?: (?:thanks|thank you))?$/.test(
      reply,
    )
  )
    return "declined";
  if (
    offered &&
    /^(?:(?:yes|yeah|yep|yup|sure|ok|okay|alright|please|i'm ready|i am ready|ready|sounds good|let's (?:do (?:it|that)|go|try(?: it)?)) ?)+$/.test(
      reply,
    )
  )
    return "agreed";
  if (s.solved) return;
  if (!s.add && s.traded && s.ones.length < s.right % 10) {
    const visible = counts(s).ones - s.ones.length;
    const observation =
      /^(?:i (?:still )?(?:see|count)|there are(?: still)?) ([a-z]+|\d{1,2})(?: ones?)?(?:[.!] (?:it's the same(?: as before)?|what do you mean|nothing changed)[.? ]*)*$/.exec(
        text,
      );
    if (observation) {
      const seen = number(observation[1]);
      if (seen !== undefined) return seen === visible ? "counted" : "recount";
    }
    const removal =
      /^(?:(?:we|i|you) (?:could|would|should|can|need to|have to) )?(?:take away|subtract|remove|cross out|minus) (.+?)(?: ones?)?$/.exec(
        text,
      );
    if (removal) {
      const n = number(removal[1]);
      if (n === s.right % 10 || n === (s.right % 10) - s.ones.length) return "remove amount";
      if (n === answer(s) % 10) return "removing remainder";
      if (n !== undefined) return "check removal";
    }
    const left =
      /^(?:no )?(?:i mean(?:t)? )?(?:there (?:are|would be) |we have )?(.+?)(?: ones?)? (?:are |would be )?(?:left|remaining|stay)$/.exec(
        text,
      );
    if (left && number(left[1]) === answer(s) % 10) return "ones left";
    if (s.focus === "remove" && number(text) === s.right % 10) return "remove amount";
    if (s.focus === "remove" && number(text) === answer(s) % 10) return "removing remainder";
    if (s.focus === "remaining" && number(text) === answer(s) % 10) return "ones left";
  }
  if (
    /\b(?:i (?:still )?(?:don't|do not) (?:know|understand|get it)|i(?:'m| am) (?:really |so |still )?(?:stuck|lost|confused)|you (?:just )?lost me|slow down|show me how|you tell me)\b/.test(
      text,
    )
  )
    return "stuck";
  if (!s.add && /\bcarr(?:y|ying|ied) (?:a |the )?(?:one|1|ten)\b/.test(text)) return "regroup";
  if (s.slow && (s.focus === "ones" || s.focus === "tens")) {
    const observation = /^(?:i see |i count |there are |there's )?(.+?)(?: (ones|tens))?$/.exec(text);
    if (observation && (!observation[2] || observation[2] === s.focus)) {
      const seen = number(observation[1]);
      if (seen !== undefined && (seen !== answer(s) || observation[1] !== text))
        return seen === counts(s)[s.focus] - s[s.focus].length ? "counted" : "recount";
    }
  }
  const value = number(text.replace(claim, "")) ?? finalClaim(text);
  if (value === undefined) return;
  const result = answer(s);
  if (value === result) return "correct";
  const regrouped = counts({ ...s, traded: true });
  if ([regrouped.ones, regrouped.tens, result % 10, Math.floor(result / 10)].includes(value)) return "intermediate";
  return diagnose(s, value);
}

export function subtractionStep(s: Lesson, intent: ReturnType<typeof interpret>) {
  if (s.solved || s.add || !s.traded || s.ones.length >= s.right % 10) return;
  const total = counts(s).ones;
  const remove = s.right % 10;
  const remain = total - remove;
  const facts =
    "The trade made " +
    total +
    " ones. The " +
    remove +
    " in " +
    s.right +
    " is the number to remove in total. " +
    s.ones.length +
    " already crossed out. ";
  if (intent === "ones left")
    return {
      focus: "tens",
      advice:
        "They found the " +
        remain +
        " ones left mentally. Keep that result. The tens after the trade are still relevant. Do not make them redo the ones.",
    } as const;
  if (intent === "removing remainder")
    return {
      focus: "remaining",
      advice:
        facts +
        "They proposed removing " +
        remain +
        ". Explain directly that " +
        remain +
        " is what stays after removing " +
        remove +
        ". Connect the amount removed to the ones digit. No clarification question. Then pause.",
    } as const;
  if (intent === "remove amount" || (intent === "stuck" && (s.focus === "remove" || s.focus === "remaining")))
    return {
      focus: "remaining",
      advice:
        facts +
        "The current step is " +
        total +
        " minus " +
        remove +
        ". Distinguish the ones left from the ones removed. Mental work is fine.",
    } as const;
  if (intent === "counted" || intent === "check removal" || (intent === "stuck" && s.slow))
    return {
      focus: "remove",
      advice:
        facts +
        (intent === "counted" ? "The visible count matches. The trade only regrouped the blocks. " : "") +
        "The ones digit of " +
        s.right +
        " gives the removal amount. Avoid recounting known quantities.",
    } as const;
}
