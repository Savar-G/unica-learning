import type { Ink, PageModel, Region } from "../contract";
import { EPSILON } from "../checks/rects";
import { placeTexts, type TextInk } from "../checks/texts";
import { RenderError, type Renderer } from "../renderer";
import { PRINTED_ROLES } from "../type-roles";
import { dayTitleLines, TITLE_ESTIMATE_BAND, WRAPPED_DAY_TITLE } from "./page-frame";
import { roleAdvanceWidth } from "./text-width";

function uncertainTitle(page: PageModel): { heading: Region; title: TextInk; lines: readonly [string, string] } | null {
  if (!page.captures.some(capture => capture.kind === "time-log")) return null;
  const heading = page.regions.find(region => region.role === "heading");
  const title = heading?.ink.at(1);
  if (!heading || heading.ink.length !== 2 || title?.kind !== "text" || title.role !== PRINTED_ROLES.heading) return null;
  const estimated = roleAdvanceWidth(title.text, title.role);
  if (estimated < title.rect.w * (1 - TITLE_ESTIMATE_BAND)) return null;
  const lines = dayTitleLines(title.text, title.rect.w, true);
  return lines && { heading, title, lines };
}

function wrappedHeading({ heading, title, lines }: NonNullable<ReturnType<typeof uncertainTitle>>): Region {
  const { top, line } = WRAPPED_DAY_TITLE;
  const ink: Ink[] = [heading.ink[0], ...lines.map((text, index) => ({
    ...title, text, rect: { ...title.rect, y: top + index * line, h: line },
  }))];
  return { ...heading, rect: { ...heading.rect, y: top, h: 2 * line }, ink };
}

/** The possible two-line form is measured separately when the bank enumerates its printed text. */
export function optionalDayHeading(page: PageModel): Region | null {
  const candidate = uncertainTitle(page);
  return candidate && wrappedHeading(candidate);
}

/** The pinned typesetter decides the day-start titles close enough to the boundary that the estimate can differ. */
export async function fitDrawnDayHeadings(renderer: Renderer, pages: readonly PageModel[]): Promise<readonly PageModel[]> {
  const measure = new Map<string, PageModel>();
  const key = (title: TextInk) => JSON.stringify([title.text, title.rect.w]);
  for (const page of pages) {
    const candidate = uncertainTitle(page);
    if (candidate && !measure.has(key(candidate.title))) {
      measure.set(key(candidate.title), { ...page, regions: [candidate.heading] });
    }
  }
  if (measure.size === 0) return pages;
  const samples = [...measure.values()];
  const report = await renderer.report(samples);
  const placed = placeTexts(samples, report.texts);
  if (placed.problems.length) throw new RenderError(placed.problems.join("\n"));
  const overflow = new Set(placed.texts.filter(({ ink, drawn }) =>
    ink.role === PRINTED_ROLES.heading && drawn.natural.w > ink.rect.w + EPSILON).map(({ ink }) => key(ink)));
  if (!overflow.size) return pages;
  return pages.map(page => {
    const candidate = uncertainTitle(page);
    if (!candidate || !overflow.has(key(candidate.title))) return page;
    const { heading } = candidate;
    const fitted = wrappedHeading(candidate);
    return { ...page, regions: page.regions.map(region => region === heading ? fitted : region) };
  });
}
