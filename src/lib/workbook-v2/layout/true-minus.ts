import { tokenText, wordToken, type Ink, type PageModel, type Region } from "../contract";

const inMath = (text: string) => text.replaceAll("-", "−");
const showPowers = (text: string) => text.replace(/\^2/g, "²").replace(/\^3/g, "³");
const inProse = (text: string) => text.replace(/(?<![\p{L}\d])-(?=\d|[abx]\^[23])|(?<=[\dxab)\]]) +-(?= +[\d(xab])/gu,
  match => match.replace("-", "−"));

function symbols(mark: Ink, prose: boolean): Ink {
  if (mark.kind === "text") return { ...mark, text: showPowers((prose ? inProse : inMath)(mark.text)) };
  if (mark.kind !== "flow") return mark;
  return {
    ...mark,
    tokens: mark.tokens.map(token => {
      if (token.notation) return token;
      const text = tokenText(token);
      const printed = showPowers((token.kind === "math" ? inMath : inProse)(text));
      return text === printed ? token : { ...token, pieces: [printed] };
    }),
  };
}

export function regionWithTrueMinus(region: Region): Region {
  if (region.role !== "question" && region.role !== "example" && region.role !== "instruction") return region;
  return {
    ...region,
    ink: region.ink.map(mark => symbols(mark, region.role === "instruction" ||
      (mark.kind === "text" && /[\p{L}]{2,}/u.test(mark.text)))),
  };
}

export function withTrueMinus(page: PageModel): PageModel {
  return { ...page, mathSymbols: "true-minus", regions: page.regions.map(regionWithTrueMinus) };
}

const ascii = (text: string) => text.replaceAll("−", "-").replaceAll("²", "^2").replaceAll("³", "^3");

export function regionWithSourceMinus(region: Region): Region {
  return {
    ...region,
    ink: region.ink.map(mark => {
      if (mark.kind === "text") return { ...mark, text: ascii(mark.text) };
      if (mark.kind !== "flow") return mark;
      return { ...mark, tokens: mark.tokens.map(token => {
        const text = tokenText(token);
        const normalized = ascii(text);
        if (token.notation || normalized === text) return token;
        return { ...token, pieces: token.kind === "word" ? wordToken(normalized).pieces : [normalized] };
      }) };
    }),
  };
}

export function withSourceMinus(page: PageModel): PageModel {
  return { ...page, regions: page.regions.map(regionWithSourceMinus) };
}
