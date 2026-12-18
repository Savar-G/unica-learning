export const isYoungLevel = (level: number) => level >= 4 && level <= 9;

export const twoWaysOnStoriesPage = (level: number) => isYoungLevel(level);

export const newIdeaFloor = (level: number) => (isYoungLevel(level) ? 2 : 3);

export const EXTRA_PRACTICE_REPEAT_PAGES = 40;
export const extraPracticeRepeats = (level: number, extraPractice: boolean, firstPage: number, page: number) =>
  extraPractice && isYoungLevel(level) && page - firstPage >= EXTRA_PRACTICE_REPEAT_PAGES;

export const twoWaysCountsAsStory = (level: number, pageType: string) => isYoungLevel(level) && pageType === "word-problems";
