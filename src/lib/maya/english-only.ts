const ENGLISH_ONLY = "I only speak English for now.";
const BRIEF = "I only speak English.";
const OFFER = "We can take shorter steps.";
export const ENGLISH_ONLY_LINES = [`${ENGLISH_ONLY} ${OFFER}`, `${BRIEF} ${OFFER}`, ENGLISH_ONLY, BRIEF] as const;

const LANGUAGE = "(?:french|spanish|punjabi|mandarin|cantonese|chinese|hindi|urdu|arabic|farsi|persian|dari|pashto|korean|japanese|tagalog|filipino|vietnamese|russian|ukrainian|portuguese|german|italian|polish|turkish|tamil|telugu|gujarati|bengali|somali|swahili|greek|hebrew|dutch|romanian|nepali|thai|indonesian|malay|(?:another|a different|my|my own|my home) language)";
const OPENING = "(?:(?:hi|hey|hello|maya|ok|okay|um|please|sorry|wait|so|but|and|i (?:don't|do not|can't) (?:get|understand)(?: it| this| that)?) )*";
const ASK = "(?:(?:can|could|will|would) (?:you|we|i) |(?:do|can|could) you know how to |i (?:want|need|would like) (?:you )?to |i'd like (?:you )?to |let's )?(?:please |just )?";
const VERB = "(?:explain|say|speak|talk|tell|teach|help|read|write|repeat|answer|ask|do|show|translate|switch|change|try)";
const OBJECT = "(?:it|this|that|me|us|to|with|the|question|problem|math|step|steps|part|answer|again|all|whole|thing|how)";
const ENDING = "(?: (?:please|instead|now|again|too|maya|to me|for me|with me))*(?: (?:because|cause|since|so) .+)?";
const REQUEST = new RegExp(`^${OPENING}(?:${[
  `${ASK}${VERB}(?: ${OBJECT}){0,6} (?:in|into|to) ${LANGUAGE}`,
  `(?:do you |${ASK})(?:speak|talk|know|use)(?: to me| with me)? ${LANGUAGE}`,
  `(?:i (?:want|need|would like)|i'd like|can (?:i|we) have) (?:it|this|that) in ${LANGUAGE}`,
  `(?:in )?${LANGUAGE} please`,
].join("|")})${ENDING}$`);

export function asksOtherLanguage(text: string): boolean {
  return text.toLowerCase().replace(/[’‘]/g, "'").split(/[.,;:!?\n]+/)
    .some((part) => REQUEST.test(part.replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim()));
}
