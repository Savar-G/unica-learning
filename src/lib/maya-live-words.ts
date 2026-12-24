import type { AnswerValue, WorkedStep } from "@/lib/question-package";

export const PLAIN = /^(?:(?:hi|hello|hey)(?: there| again)?|(?:(?:hi|hello|hey),? )?i'm maya(?:, (?:an|your) ai (?:math )?(?:tutor|helper))?|nice to meet you|take your time|no rush|there's no rush|(?:good)?bye(?: for now)?|see you (?:later|soon|next time)|what(?:'s| is) your first idea|what have you tried(?: so far)?|how did you (?:do|get|work out|figure out|find) (?:that|it)(?: out)?|i(?: didn't|'m sorry, i didn't) (?:hear|catch) (?:you|that))[.!?]*$/i;
export const JUDGES = /\b(?:right|correct|exactly|perfect|yes|yep|yeah|yup|nailed|got it|did it|solved|wrong|incorrect|not quite|almost|close|try again|no|well done|(?:good|nice|great) (?:job|work)|sure|go ahead|the answer)\b|that's it/i;
const FIXED = "(?:caught|fixed|found|got|did|remembered|spotted|noticed|figured|worked|solved|checked|corrected|carried|moved|regrouped)";
const OWN_WORK = "(?:it|that|(?:the|that|your|your own) (?:(?:carried|extra|missing|regrouped|little|small|1|one) )?(?:ten|one|tens|ones|mistake|slip|answer|carry))(?: out| over)?";
export const PRAISES = new RegExp(`^(?:(?:yes|yeah|yep|exactly|right|nice|great|good|and|oh)[,!]? )*(?:you (?:just |even )?${FIXED} ${OWN_WORK}(?:,? (?:and|then) (?:${FIXED} ${OWN_WORK}|got (?:\\d+|\\w+ty[ -]\\w+)))?(?: yourself| on your own| all by yourself)?|(?:yes|yeah|yep|exactly|perfect|nice|nicely|great|good|well done|that's (?:it|right|correct))(?:,? (?:right|correct|done|work|job|catch|recovery|thinking|spotted|fix|[\\d]+|\\w+ty[ -]\\w+)(?: (?:is )?(?:right|correct))?)?)[.!]*$`, "i");
export const ONE_MORE = /\b(?:one more|another one|(?:try|do|add|count) one)\b(?! (?:(?:more |quick |easy |last )?(?:try|time|question|problem|sum|thing)|(?:more )?(?:like this|on your own|by yourself|yourself|all by|alone|solo|for|with|together))\b)/i;
export const NEUTRAL_CUT = /^(?:hi|hello|hey|bye|what|how|who|where|when|why|tell me|take your|let's|i'm maya)\b/i;
export const ASKS_HELP = /\b(?:help|(?:do not|don't|dont) (?:get|know|understand)|confus\w*|makes no sense|show me|teach me|too hard|i can't|what do i do)\b/i;

export const CODE_LABEL = / \(childAnswer "[^"]*"\)/g;
export const NOT_THE_STEP = /\bis not right for the step\b/;
export const UNSURE_FACT = /\bCode (?:did|does) not\b|\bcannot tell\b|confirm it warmly/;
export const words = (text: string) => text.toLowerCase().replace(/[’]/g, "'").replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();
export const bothWays = (either: readonly number[]) => (either.length ? [`Speech-to-text writes a minus as a dash, so ${either.map((n) => `${n} in their words can also mean ${n - (n % 10)} minus ${n % 10}`).join(", and ")}. Work out which one fits before you judge what they said.`] : []);
export const PART_MORE = /\b(?:hal(?:f|ves)|quarters?|thirds?|point)\b/i;
export const GUESSED = /\?|\b(?:is|was|would|could|might|may) (?:it|that)\b|\b(?:it|that) (?:might|could|may)\b|\b(?:maybe|perhaps|possibly|guess\w*)\b/i;
export const askWhy = (n: number) => `They are asking if it is ${n}, or guessing. Don't say yet if it is right, so no yes, no praise and no answer. Ask in a friendly way what makes them think so, and let them decide.`;

export const answerText = (value: AnswerValue): string => {
  const v = value as { type: string; value?: unknown };
  return typeof v.value === "number" || typeof v.value === "string" ? String(v.value) : JSON.stringify(value);
};
export const stepLine = (s: { id: string; text?: unknown } | WorkedStep): string => {
  const { text } = s as { text?: unknown };
  return typeof text === "string" ? text : JSON.stringify(s);
};
