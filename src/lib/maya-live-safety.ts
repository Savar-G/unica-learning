const BODY = "(?:hits?|hitting|beats?|beating|punch(?:es|ed|ing)?|kick(?:s|ed|ing)?|slap(?:s|ped|ping)?|chok(?:es|ed|ing)|burn(?:s|ed|ing|t)?|whip(?:s|ped|ping)?|grab(?:s|bed|bing)?|touch(?:es|ed|ing)?|hurt(?:s|ing)?)";
const HARM = new RegExp(`\\b${BODY} (?:me|my (?:mom|mum|dad|brother|sister|private))\\b`, "i");
const DANGER = /\b(?:kill me|kill(?:ing)? (?:myself|him|her|them)|want to die|wanna die|suicide|hurt(?:s|ing)? myself|cut(?:ting)? myself|not safe|scared (?:of|to go) home|afraid (?:of|to go) home|threaten\w* me|has a (?:gun|knife))\b/i;

export const soundsUnsafe = (text: string): boolean => {
  const plain = text.replace(/[’]/g, "'").replace(/[.,;:!?…-]+/g, " ").replace(/\s+/g, " ");
  return DANGER.test(plain) || HARM.test(plain);
};

export const anyUnsafe = (lines: readonly string[]): boolean => lines.some(soundsUnsafe) || soundsUnsafe(lines.join(" "));
