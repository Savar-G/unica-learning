import type { PageModel, Region } from "../contract";
import { EPSILON } from "../checks/rects";
import { placeTexts, type TextInk } from "../checks/texts";
import { RenderError, type Renderer } from "../renderer";
import { PRINTED_ROLES } from "../type-roles";
import { bestDayTitleSplit, dayTitleSplits, frame, headingTexts, TITLE_ESTIMATE_BAND, WRAPPED_DAY_TITLE } from "./page-frame";
import { roleAdvanceWidth } from "./text-width";

interface DayHeading { heading: Region; title: TextInk }

/** The title on a day start close enough to the available width that the actual drawing decides its layout. */
export function measuredDayHeading(page: PageModel): DayHeading | null {
  if (!page.captures.some(capture => capture.kind === "time-log")) return null;
  const heading = page.regions.find(region => region.role === "heading");
  const title = heading?.ink.at(1);
  if (!heading || title?.kind !== "text" || title.role !== PRINTED_ROLES.heading) return null;
  if (!page.topicTitle.includes(" ") || roleAdvanceWidth(page.topicTitle, title.role) < title.rect.w * (1 - TITLE_ESTIMATE_BAND)) return null;
  return { heading, title: { ...title, text: page.topicTitle } };
}

/** Rank the fitting breaks by their actual widths in the bundled print font. */
export async function fitDrawnDayHeadings(renderer: Renderer, pages: readonly PageModel[]): Promise<readonly PageModel[]> {
  const candidates = pages.map(measuredDayHeading);
  const source = candidates.find(candidate => candidate !== null);
  if (!source) return pages;
  const titles = new Set(candidates.flatMap(candidate => candidate ? [candidate.title.text] : []));
  const strings = [...new Set([...titles].flatMap(title => [title, ...dayTitleSplits(title).flat()]))];
  const { top, line } = WRAPPED_DAY_TITLE;
  const perPage = Math.floor((pages[0].size.h - top) / line);
  const samples = Array.from({ length: Math.ceil(strings.length / perPage) }, (_, i): PageModel => {
    const ink = strings.slice(i * perPage, (i + 1) * perPage).map((text, row): TextInk => ({
      ...source.title, text, rect: { ...source.title.rect, y: top + row * line, h: line },
    }));
    return { ...pages[0], captures: [], regions: [{ ...source.heading, rect: { ...source.heading.rect, y: top, h: ink.length * line }, ink }] };
  });
  const report = await renderer.report(samples);
  const placed = placeTexts(samples, report.texts);
  if (placed.problems.length) throw new RenderError(placed.problems.join("\n"));
  const widths = new Map(placed.texts.map(({ ink, drawn }) => [ink.text, drawn.natural.w]));
  const width = (text: string) => widths.get(text) ?? Infinity;

  let changed = false;
  const fitted = pages.map((page, index) => {
    const candidate = candidates[index];
    if (!candidate) return page;
    const { heading, title } = candidate;
    const room = title.rect.w + EPSILON;
    const overflows = width(title.text) > room;
    const lines = overflows ? bestDayTitleSplit(title.text, room, width) : null;
    // Preserve the drawing check's ordinary width diagnostic when no split fits.
    if (overflows && !lines) return page;
    const [code, ...shown] = heading.ink;
    const texts = lines ?? [title.text];
    if (shown.length === texts.length && shown.every((ink, i) => ink.kind === "text" && ink.text === texts[i])) return page;

    const rect = lines ? { ...heading.rect, y: top, h: 2 * line } : { ...frame(page.side).heading, w: heading.rect.w };
    const ink = lines ? lines.map((text, i) => ({ ...title, text, rect: { ...title.rect, y: top + i * line, h: line } }))
      : [{ ...title, rect: headingTexts(rect, page.topicCode, true).title }];
    changed = true;
    return { ...page, regions: page.regions.map(region => region === heading ? { ...heading, rect, ink: [code, ...ink] } : region) };
  });
  return changed ? fitted : pages;
}
