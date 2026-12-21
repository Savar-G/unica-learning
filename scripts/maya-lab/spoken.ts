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

export function interpret(s: Lesson, transcript: string) {
  const text = transcript
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/([a-z])[-‐‑]([a-z])/g, "$1 $2")
    .replace(/[,…]/g, " ")
    .trim()
    .replace(/[.!]+$/, "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(?:(?:oh+|uh+|um+|ah+|hmm+|well|okay|so|actually)[.!]* )+/, "");
  const offered = s.solved || s.spoken !== undefined;
  if (
    offered &&
    /^(?:(?:yes|yeah|sure) )?(?:please )?(?:give me another(?: one| problem| question)?|next (?:one|question|problem)|let's (?:try|do) another(?: one)?|one more)(?: please)?$/.test(
      text,
    )
  )
    return "next";
  if (offered && /^(?:no|nope|no thanks|i (?:don't|do not) want to(?: explain)?)$/.test(text)) return "declined";
  if (s.solved) return;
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
  const value = number(
    text.replace(/^(?:i got|i get|it's|it is|the answer is|my answer is|that's|that is|that makes) /, ""),
  );
  if (value === undefined) return;
  const result = answer(s);
  if (value === result) return "correct";
  const regrouped = counts({ ...s, traded: true });
  if ([regrouped.ones, regrouped.tens, result % 10, Math.floor(result / 10)].includes(value)) return "intermediate";
  return diagnose(s, value);
}
