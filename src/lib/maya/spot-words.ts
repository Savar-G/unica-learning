const FILLER = "(?:(?:um+|uh+|oh|okay|ok|so|well),?\\s+)*";

export function spotWordsAsClaim(text: string): string {
  let t = text.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, " ").trim();
  t = t.replace(/\b(?:the |a )?(?:right|correct|real) (?:answer|number|one)\b/g, "the fix");
  t = t.replace(/\bthe answer (?:given|on the page|on my page) is\b/g, "it is");
  t = t.replace(/\b(?:is not|isn't|not)\s+(?:right|correct)\b/g, "wrong");
  t = t.replace(/\b(?:right|correct)\b/g, "yes").replace(/\b(?:wrong|incorrect)\b/g, "no");
  t = t.replace(new RegExp(`^${FILLER}(?:it's|it is|that's|that is|the answer is|the fix is|i got)\\s+(\\d[\\d,]*(?:\\.\\d+)?)(,?\\s+so\\s+)`), "$1$2");
  t = t.replace(new RegExp(`^${FILLER}(yes|no)[,.!]?\\s+((?:it's|it is|that's|that is)\\s+\\1)\\b`), "$2");
  return t;
}
