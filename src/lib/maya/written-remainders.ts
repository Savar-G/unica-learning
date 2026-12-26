const WORD = "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)";
const NUMBER = `(?:\\d+|${WORD}(?:(?:[\\s-]+|(?<=hundred)\\s+and\\s+)${WORD})*)`;
const LINK = "(?:(?:and|with|but|then|the|a|my|its|there['’]?s|there is|there are|it has|i have|i had)\\s+)";
const GAP = `(?:\\s*[,;.]\\s*${LINK}*|\\s+${LINK}+)`;
const QUOTIENT = "(?:(?:(?:the|my)\\s+)?quotient\\s+(?:(?:is|was|equals)\\s+)?)?";
const NAMED = new RegExp(`\\b${QUOTIENT}(${NUMBER})(?:\\s+times)?(?:${GAP}|\\s+)remainder\\s+(?:(?:is|was|of|equals)\\s+)?(${NUMBER})\\b`, "gi");
const LEFT = new RegExp(`\\b${QUOTIENT}(${NUMBER})(?:\\s+times)?${GAP}(${NUMBER})\\s+(?:(?:is|are|was|were)\\s+)?(?:left\\s?over|remaining|left(?!\\s+(?:to|in|side|digit)\\b))\\b`, "gi");
const WORKING = /(?:\b(?:by|into|times|minus|plus|take away)\b|[÷×+−*/-])[^.!?]*$/i;
const NOT_DIVIDING = /(?:\b(?:into|times|minus|plus|take away)\b|[×+−*-])[^.!?]*$/i;
const RESULT = /\b(?:is|equals|makes|gives)\s*$|=\s*$/i;

export function writtenRemainders(text: string): string {
  const join = (found: string, quotient: string, remainder: string, at: number, all: string) => {
    const before = all.slice(0, at);
    const working = WORKING.test(before) && (NOT_DIVIDING.test(before) || !RESULT.test(before));
    return working ? found : `${quotient} remainder ${remainder}`;
  };
  return text.replace(NAMED, join).replace(LEFT, join);
}
