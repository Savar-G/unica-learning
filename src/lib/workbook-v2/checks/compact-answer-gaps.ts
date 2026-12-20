import { FULL_WIDTH_WIDE_ANSWER, type PageModel, type Region } from "../contract";
import { LEVEL_SIX_EQUALS_CLEARANCE } from "../layout/worksheet-math-ink";
import { bottom, EPSILON, near } from "./rects";
import type { PlacedTexts } from "./texts";

export function answerGapProblems({ texts, maths }: PlacedTexts): { page: PageModel; region: Region; gap: number }[] {
  const answersByPage = new Map<PageModel, Map<string, Region[]>>();
  return [...texts, ...maths.filter(mark => mark.page.mathStyle === "stix")].flatMap(({ page, region, ink, drawn }) => {
    if (!page.fullAdvanceClearance || region.role !== "question" || !region.item || !drawn.text.endsWith("=")) return [];
    let byItem = answersByPage.get(page);
    if (!byItem) {
      byItem = new Map();
      for (const box of page.regions) {
        if (box.role !== "answer" || !box.item || box.ink[0]?.kind !== "outline") continue;
        const answers = byItem.get(box.item);
        if (answers) answers.push(box);
        else byItem.set(box.item, [box]);
      }
      answersByPage.set(page, byItem);
    }
    const axis = ink.rect.y + ink.rect.h / 2;
    const boxes = byItem.get(region.item) ?? [];
    const next = region.ink[region.ink.indexOf(ink) + 1];
    const finalBox = boxes.length === 1 && !next ? boxes[0] : undefined;
    const answer = finalBox ?? boxes.filter(({ rect }) => rect.x >= drawn.start.x - EPSILON &&
      axis >= rect.y - EPSILON && axis <= bottom(rect) + EPSILON &&
      (!next || next.rect.x >= rect.x - EPSILON || next.rect.y >= bottom(rect) - EPSILON))
      .sort((a, b) => a.rect.x - b.rect.x)[0];
    if (!answer) return [];
    const outline = answer.ink[0];
    const edge = Math.max(drawn.end.x, drawn.start.x + drawn.natural.w);
    const gap = answer.rect.x - (outline.kind === "outline" ? outline.width / 2 : 0) - edge;
    return gap < LEVEL_SIX_EQUALS_CLEARANCE - EPSILON ? [{ page, region, gap }] : [];
  });
}

export function inlineQuestionMarks(page: PageModel, { texts, maths, flows }: PlacedTexts) {
  const question = (mark: { page: PageModel; region: Region }) => mark.page === page && mark.region.role === "question";
  const lines = [...texts, ...maths].filter(question);
  const signs = lines.filter(mark => mark.drawn.text === "=");
  const prompts = [
    ...lines.filter(mark => mark.drawn.text !== "="),
    ...flows.filter(question).flatMap(({ region, pieces }) => pieces.map(({ drawn }) => ({ region, drawn }))),
  ];
  return { signs, prompts };
}

export function inlineAnswerColumnProblems(pages: readonly PageModel[], placed: PlacedTexts): { page: PageModel; problem: string }[] {
  return pages.flatMap(page => {
    if (page.template !== FULL_WIDTH_WIDE_ANSWER || !page.fullAdvanceClearance) return [];
    const questions = page.regions.filter(region => region.role === "question");
    const answers = page.regions.filter(region => region.role === "answer");
    const { signs, prompts } = inlineQuestionMarks(page, placed);
    if (!questions.length || questions.length !== signs.length || questions.length !== answers.length ||
        questions.some(region => !prompts.some(mark => mark.region === region))) {
      return [{ page, problem: "the inline questions and answer boxes could not all be measured" }];
    }
    const column = signs[0].drawn.start.x;
    const left = questions[0].rect.x;
    const widest = Math.max(...prompts.map(mark => mark.drawn.end.x));
    const aligned = questions.every(region => near(region.rect.x, left) &&
      near(Math.min(...prompts.filter(mark => mark.region === region).map(mark => mark.drawn.start.x)), left));
    return aligned && signs.every(sign => near(sign.drawn.start.x, column)) &&
      answers.every(answer => near(answer.rect.x, answers[0].rect.x)) &&
      column - widest >= -EPSILON && column - widest <= 12 + EPSILON
      ? [] : [{ page, problem: "the inline questions must start at the left and have one answer column after the widest question" }];
  });
}
