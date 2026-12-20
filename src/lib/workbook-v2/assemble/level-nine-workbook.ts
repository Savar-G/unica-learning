import type { Snapshot } from "../bank/snapshot";
import { validateSnapshot } from "../bank/snapshot";
import { REFERENCE_PAGE_ALIGNMENT } from "../build/book-input";
import { pinnedItems } from "../build/pinned-questions";
import { STORY_SHAPE_ID } from "../shapes/story";
import { bindSheet } from "../themes/sheets";
import { DEFAULT_INTEREST } from "../themes/types";
import { planBook } from "../build/build-book";
import { readLevelConfig, WORKBOOK_1_PACES } from "./level-config";
import { planBookDays } from "./plan-book";
import { position } from "./position";
import { planWorkbook } from "./workbook-plan";

export const LEVEL_NINE_STARTS = ["9-1", "9-10", "9-14", "9-18"] as const;
export type LevelNineStart = (typeof LEVEL_NINE_STARTS)[number];
const LEVEL_NINE_REGIONS = ["CA", "US"] as const;
export type LevelNineRegion = (typeof LEVEL_NINE_REGIONS)[number];

type AtlasOptions = { region: LevelNineRegion; childId: string; bookId: string; attempt?: 1 | 2 | 3 };
type StarterOptions = Omit<AtlasOptions, "attempt"> & { start: LevelNineStart };

function catalogueProblems(snapshot: Snapshot): string[] {
  const sheets = [...snapshot.sheets.values()];
  if (sheets.length !== 200) {
    return ["A Level 9 catalogue needs all 200 sheets."];
  }
  const stories = snapshot.stories;
  if (!stories || LEVEL_NINE_REGIONS.some(region => !stories.packs.has(region))) {
    return ["A Level 9 catalogue needs both CA and US region packs."];
  }
  return sheets.flatMap((sheet, index) => {
    const page = 2 * index + 1;
    const topic = `9-${Math.floor(index / 10) + 1}`;
    if (sheet.firstPage !== page || sheet.topic.code !== topic || !sheet.front.fixedQuestions || !sheet.back.fixedQuestions) {
      return [`Sheet "${sheet.id}" needs fixed faces at pages ${page} and ${page + 1} of topic ${topic}.`];
    }
    const sides = ["front", "back"] as const;
    if (!sides.some(side => sheet[side].rows.some(row => row.shape.id === STORY_SHAPE_ID))) return [];
    return LEVEL_NINE_REGIONS.flatMap(region => {
      const localized = bindSheet(sheet, stories, { region, interest: DEFAULT_INTEREST });
      return sides.flatMap(side => {
        const checked = pinnedItems(localized, 1, side, localized[side].fixedQuestions!);
        return "problems" in checked ? checked.problems.map(problem => `${region}: ${problem}`) : [];
      });
    });
  });
}

export function readLevelNineCatalogue(raw: unknown) {
  const validated = validateSnapshot(raw);
  if (!validated.ok) return validated;
  const problems = catalogueProblems(validated.snapshot);
  return problems.length ? { ok: false as const, problems } : validated;
}

export function planLevelNineAtlas(raw: unknown, { region, childId, bookId, attempt = 1 }: AtlasOptions) {
  const catalogue = readLevelNineCatalogue(raw);
  if (!catalogue.ok) return catalogue;
  return planBook({ snapshot: raw, book: { bookId, childId, region, pageLayout: REFERENCE_PAGE_ALIGNMENT,
    sheets: [...catalogue.snapshot.sheets.keys()].map((sheetId, index) => ({
      sheetId, attempt, startsDay: index % 7 === 0 || index % 7 === 3,
      qr: { front: `${bookId}-${index + 1}-a`, back: `${bookId}-${index + 1}-b` },
    })),
  } });
}

export function planLevelNineStarter(raw: unknown, { region, childId, bookId, start }: StarterOptions) {
  const catalogue = readLevelNineCatalogue(raw);
  if (!catalogue.ok) return catalogue;
  const { snapshot } = catalogue;
  const first = [...snapshot.sheets.values()].find(sheet => sheet.topic.code === start);
  const levelConfig = WORKBOOK_1_PACES.find(pace => pace.names.includes("9"))?.config;
  if (!first || !LEVEL_NINE_STARTS.includes(start) || !levelConfig) {
    return { ok: false as const, problems: ["Choose a supported Level 9 Workbook 1 start."] };
  }
  const placed = position({ childId, startSheetId: first.id }, [], [], [], snapshot);
  if (!placed.ok) return placed;
  const pace = readLevelConfig(levelConfig);
  if (!pace.ok) return pace;
  const days = planBookDays(placed, pace.config, snapshot);
  if (!days.ok) return days;
  const scheduled = planWorkbook({ snapshot, levelConfig: pace.config, bookId, childId, region, position: placed,
    qrTokens: Array.from({ length: 2 * days.sheets.length }, (_, i) => `${bookId}-${i + 1}`),
  });
  if (!scheduled.ok) return scheduled;
  return planBook({ snapshot: raw, book: { ...scheduled.request, pageLayout: REFERENCE_PAGE_ALIGNMENT } });
}
