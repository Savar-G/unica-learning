const KIND =
  "(?:(?:real|actual|true|living|fake|pretend)\\s+)?(?:person|people|human(?:\\s+being)?|humans|robot|robo|bot|chat\\s*bot|ai|a\\s?\\.?\\s?i\\.?|artificial(?:\\s+intelligence)?|computer|machine|program|app|chat\\s*gpt|siri|alexa|android|cyborg)";
const SELF = `(?:${KIND}|(?:(?:real|actual)\\s+)?(?:lady|girl|woman|man|guy|boy|teacher|tutor|grown-?up|adult|kid))`;
const FILL = "(?:(?:really|actually|even|just|like|maybe|not|an?|the|one|of|those|some|kind|sort)\\s+){0,4}";
const STATE = "(?:real|alive|living|fake|pretend|human)";

const PATTERNS: readonly RegExp[] = [
  new RegExp(`\\b(?:are|r)\\s+(?:you|u|ya)\\s+${FILL}${SELF}\\b`, "i"),
  new RegExp(`\\b(?:are|r)\\s+(?:you|u|ya)\\s+${FILL}${STATE}\\b`, "i"),
  new RegExp(`\\bis\\s+(?:maya|this)\\s+(?:(?:really|actually|even|just|an?)\\s+){0,3}(?:${KIND}\\b|${STATE}\\s*(?:,?\\s*maya)?\\s*[?.!]*$)`, "i"),
  new RegExp(`\\b(?:am\\s+i|are\\s+we)\\s+(?:talking|speaking|chatting|texting|working)\\s+(?:to|with)\\s+(?:(?:a|an|the|real|actual|really)\\s+){0,3}${KIND}\\b`, "i"),
  new RegExp(`\\bis\\s+there\\s+(?:(?:a|an|real|actual)\\s+){0,2}(?:person|human|people|teacher|grown-?up)\\b`, "i"),
  new RegExp(`\\b(?:you'?re|you\\s+are|ur|maya\\s+is)\\s+${FILL}(?:${KIND}|${STATE})\\b[^.?!]*\\?`, "i"),
  /^(?:(?:so|um+|hey|wait|but|and|ok(?:ay)?|maya)\s*,?\s+)?(?:who|what)\s+(?:are|r)\s+(?:you|u)(?:\s+(?:really|actually|exactly))?\s*[?.!]*$/i,
  /^(?:(?:so|um+|hey|wait|but|and|ok(?:ay)?)\s*,?\s+)?who(?:\s+is|'s)\s+(?:this|that|maya|talking)\s*[?.!]*$/i,
];

export function asksIdentity(text: string): boolean {
  if (typeof text !== "string") return false;
  const plain = text.replace(/[‘’ʼ]/g, "'").replace(/[ \t]+/g, " ").trim();
  if (!plain) return false;
  const sentences = plain.split(/(?<=[?!.])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  return sentences.some((x) => PATTERNS.some((p) => p.test(x)));
}

const IDENTITY_WORD = /\b(?:real|person|people|human|humans|somebody|someone|ai|a\.\s?i\.?|robot|robo|bot|chat\s*bot|computer|machine|alive|live person|actual|who are you|what are you|who is this)\b/i;
export function mayAskIdentity(text: string): boolean {
  if (typeof text !== "string") return false;
  return IDENTITY_WORD.test(text.replace(/[‘’ʼ]/g, "'")) || asksIdentity(text);
}
