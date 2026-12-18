import type { BookItem, PageModel, Region } from "../contract";
import { tailOf } from "./blank";

export const BOOK_CHECKS = ["source", "layout", "level"] as const;
export type BookCheck = (typeof BOOK_CHECKS)[number];

export const NONE = "none" as const;

export interface BookFinding {
  check: BookCheck;
  rule: string;
  sheet: string;
  page: number | typeof NONE;
  slot: string;
  message: string;
}

const TITLES: Readonly<Record<BookCheck, string>> = { source: "Source", layout: "Layout", level: "Level" };

export function formatFinding({ check, sheet, page, slot, message }: BookFinding): string {
  const text = message.endsWith(".") ? message : `${message}.`;
  return `${TITLES[check]} check, sheet "${sheet}", page ${page}, slot "${slot}": ${text}`;
}

export interface Place { sheet: string; page: number | typeof NONE; slot: string }

export const BOOK_PLACE: Place = { sheet: NONE, page: NONE, slot: NONE };

export const pagePlace = (page: PageModel, slot = "page"): Place => ({ sheet: page.sheetId, page: page.page, slot });

export const pageIdOf = (item: Pick<BookItem, "id">): string => item.id.slice(0, item.id.lastIndexOf("/"));

export const attemptOf = (item: Pick<BookItem, "id">): number => Number(item.id.split("/")[1]);

export function itemPlaces(pages: readonly PageModel[], items: readonly BookItem[]): (item: BookItem) => Place {
  const byPage = new Map(pages.map((page) => [page.id, page]));
  const slots = new Map<string, string>();
  for (const region of pages.flatMap((p) => p.regions)) if (region.role === "slot" && region.item !== null) slots.set(region.item, tailOf(region.id));
  const known = new Map(items.map((item) => {
    const page = byPage.get(pageIdOf(item));
    const slot = slots.get(item.id) ?? `slot-${item.number}`;
    return [item.id, page ? pagePlace(page, slot) : { sheet: item.sheetId, page: NONE, slot }] as const;
  }));
  return (item) => known.get(item.id) ?? { sheet: item.sheetId, page: NONE, slot: `slot-${item.number}` };
}

export const finder = (check: BookCheck, into: BookFinding[]) => (rule: string, place: Place, message: string): void => { into.push({ check, rule, ...place, message }); };

const QUOTED = /"([^"]+)"/g;
const PAGE_FIRST = /^Page (\d+): /;
const FILE_PAGE = /\bon page (\d+) of the file\b/;
const QUESTION_FIRST = /^question (\d+)\b/;

export function placeNamer(pages: readonly PageModel[]): (message: string, within?: PageModel | null) => Place {
  const ids = new Map(pages.flatMap((page) => page.regions.map((region) => [region.id, { page, region }] as const)));
  const byNumber = new Map(pages.map((page) => [page.page, page]));
  return (message, within) => {
    const printed = PAGE_FIRST.exec(message);
    const page = within ?? (printed ? byNumber.get(Number(printed[1])) ?? null : null);
    for (const [, quoted] of message.matchAll(QUOTED)) {
      const byId = ids.get(quoted);
      if (byId) return pagePlace(byId.page, tailOf(byId.region.id));
      const own: Region | undefined = page?.regions.find((r) => tailOf(r.id) === quoted);
      if (page && own) return pagePlace(page, quoted);
    }
    if (page) {
      const question = QUESTION_FIRST.exec(withoutPage(message));
      return pagePlace(page, question ? `slot-${question[1]}` : "page");
    }
    const file = FILE_PAGE.exec(message);
    const drawn = file ? pages[Number(file[1]) - 1] : undefined;
    return drawn ? pagePlace(drawn) : BOOK_PLACE;
  };
}

export const withoutPage = (message: string): string => message.replace(PAGE_FIRST, "");
