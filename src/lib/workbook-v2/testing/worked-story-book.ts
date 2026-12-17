import { isWorkedStory, type WorkedStory } from "../bank/authored-example";
import { LEVEL_5_PAGE_LAYOUT } from "../build/book-input";
import { planBook } from "../build/build-book";
import type { StoryQuestion } from "../shapes/story";
import { BARE_SUMS, levelFiveStoriesSnapshot, STORY_TOPIC_CODES, storySheetOf } from "./level-five-repeats";

type Bank = NonNullable<Parameters<typeof levelFiveStoriesSnapshot>[0]>;
export const CHILDREN = Array.from({ length: 12 }, (_, i) => `made-up-child-${i}`);
/** A book that opens with the story page of a topic again. The bare sums of the bank, if any, follow in the same topic. */
function plan(code: string, bank: Bank = {}, childId = CHILDREN[0]) {
  return planBook({ snapshot: levelFiveStoriesSnapshot(bank), book: {
    bookId: "repeated-stories", childId, region: "CA", pageLayout: LEVEL_5_PAGE_LAYOUT,
    sheets: [storySheetOf(code), ...(bank.bare ? [BARE_SUMS] : [])].map((sheetId, i) => ({ sheetId, attempt: 2, startsDay: i === 0, qr: { front: `front-${i}`, back: `back-${i}` } })),
  } });
}
// Selection-only cases share the same default book. Different children or bank inputs still make a new plan.
const defaultPlans = new Map<string, ReturnType<typeof plan>>();

export function book(code: string, bank: Bank = {}, childId = CHILDREN[0]) {
  if (childId !== CHILDREN[0] || Object.keys(bank).length > 0) return plan(code, bank, childId);
  const saved = defaultPlans.get(code);
  if (saved) return saved;
  const result = plan(code);
  defaultPlans.set(code, result);
  return result;
}

/** The topics up to this one. */
export const upTo = (code: string) => STORY_TOPIC_CODES.slice(0, STORY_TOPIC_CODES.indexOf(code) + 1);
export function opened(code: string, bank?: Bank, childId?: string): { solution: WorkedStory; stories: StoryQuestion[]; answers: string[] } {
  const plan = book(code, bank, childId);
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  const solution = plan.source.sheets[0].sheet.front.authoredExample!;
  if (!isWorkedStory(solution)) throw new Error("the Solution of a story page is no story");
  const items = plan.items.filter(({ sheetId }) => sheetId === storySheetOf(code));
  return { solution, stories: items.map(({ question }) => question as StoryQuestion), answers: items.map(({ answer }) => answer.parts[0].value) };
}
