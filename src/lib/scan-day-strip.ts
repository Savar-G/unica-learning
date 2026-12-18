import { localDay, PACIFIC_ZONE, type FamilyZone } from "@/lib/family-time";
import type { DayPage, PageMarks, StackPhoto, StackTile } from "@/lib/scan-stack";

export type StripState = "marked" | "marking" | "sent" | "ready" | "checking" | "saved" | "retake" | "todo";

export interface StripTile {
  pageId: string;
  pageNumber: number;
  name: string | null;
  state: StripState;
  tileKey: string | null;
  photoId: string | null;
  marks: PageMarks | null;
  label: string;
}

export interface DayStrip {
  workbookId: string;
  day: string;
  tiles: StripTile[];
  done: number;
  total: number;
  countText: string;
  complete: boolean;
  nextDay: string | null;
  allDone: boolean;
  back: number;
  hasPrevious: boolean;
}

const STATE_WORDS: Record<StripState, string> = {
  marked: "marked", marking: "marking", sent: "sent for marking", ready: "ready, not sent yet", checking: "checking",
  saved: "saved", retake: "needs another photo", todo: "still to scan",
};
export const stripWords = (state: StripState) => STATE_WORDS[state];

function stateOf(tile: StackTile | undefined, photo: StackPhoto | undefined, marking: boolean): StripState {
  if (!tile) return "todo";
  if (tile.status === "sent") return !marking ? "sent" : photo?.marks?.complete ? "marked" : "marking";
  if (tile.status === "refused") return "retake";
  if (tile.status === "ready") return "ready";
  if (tile.status === "saved" || tile.status === "unavailable") return "saved";
  return "checking";
}

export function dayStrip(o: { photos: readonly StackPhoto[]; pages: readonly DayPage[]; tiles: readonly StackTile[]; marking: boolean; back?: number }): DayStrip | null {
  if (!o.pages.length) return null;
  const order = new Map(o.pages.map((p, i) => [p.id, i]));
  const known = o.photos.filter((p) => order.has(p.pageId));
  const located = [...known, ...o.tiles.filter((t) => t.retake && t.pageId && order.has(t.pageId)).map((t) => {
    const page = o.pages[order.get(t.pageId!)!];
    return { pageId: page.id, workbookId: page.workbookId, book: page.book };
  })];
  const books = o.pages.map((p) => ({ id: p.workbookId, book: p.book }));
  const newestBook = (located.length ? located.map((p) => ({ id: p.workbookId, book: p.book })) : books).sort((a, b) => b.book - a.book)[0].id;
  const inBook = o.pages.filter((p) => p.workbookId === newestBook);
  const latest = located.filter((p) => p.workbookId === newestBook).sort((a, b) => order.get(b.pageId)! - order.get(a.pageId)!)[0];
  const current = latest ? o.pages[order.get(latest.pageId)!] : inBook[0];
  if (!current) return null;
  const days = [...new Set(inBook.map((p) => p.day))];
  const currentAt = Math.max(0, days.indexOf(current.day));
  const back = Math.min(Math.max(0, Math.floor(o.back ?? 0)), currentAt);
  const anchor = { day: days[currentAt - back] };
  const tileOf = new Map(o.tiles.filter((t) => t.photoId).map((t) => [t.photoId!, t]));
  const photoOf = new Map<string, StackPhoto>();
  for (const p of [...known].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) photoOf.set(p.pageId, p);
  const tiles = inBook.filter((p) => p.day === anchor.day).map((p): StripTile => {
    const photo = photoOf.get(p.id);
    const tile = o.tiles.find((t) => t.retake && t.pageId === p.id) ?? (photo ? tileOf.get(photo.id) : undefined);
    const state = stateOf(tile, photo, o.marking);
    return { pageId: p.id, pageNumber: p.pageNumber, name: p.name, state, tileKey: tile?.key ?? null, photoId: photo?.id ?? null, marks: photo?.marks ?? null, label: tile?.retake && state === "checking" ? `Checking page ${p.pageNumber}…` : `Page ${p.pageNumber}, ${STATE_WORDS[state]}` };
  });
  const done = tiles.filter((t) => (o.marking ? t.state === "marked" : t.state !== "todo" && t.state !== "retake")).length;
  const complete = done === tiles.length;
  const next = back ? null : days[currentAt + 1] ?? null;
  return {
    workbookId: newestBook, day: anchor.day, tiles, done, total: tiles.length,
    countText: `${done} of ${tiles.length} ${tiles.length === 1 ? "page" : "pages"} ${o.marking ? "marked" : "scanned"}`,
    back, hasPrevious: currentAt - back > 0,
    complete, nextDay: complete ? next : null, allDone: !back && complete && !next && inBook.every((p) => {
      const photo = photoOf.get(p.id);
      const state = stateOf(photo ? tileOf.get(photo.id) : undefined, photo, o.marking);
      return o.marking ? state === "marked" : state !== "todo" && state !== "retake";
    }),
  };
}

export function pageScore(marks: PageMarks | null | undefined): string {
  if (marks?.unfinished) return "Looks unfinished: scan it when it's done";
  if (!marks || (!marks.scored && !marks.complete)) return "Marking…";
  const practise = marks.toPractise ? ` · ${marks.toPractise} to practise` : "";
  if (marks.complete) return `${marks.right} of ${marks.total}${practise}`;
  return `${marks.right} of ${marks.scored} so far · ${marks.waiting} being checked`;
}

export function todaysPages(photos: readonly StackPhoto[], now: number, timeZone: FamilyZone = PACIFIC_ZONE): { pages: StackPhoto[]; right: number; scored: number; marking: number } {
  const today = localDay(now, timeZone);
  const pages = photos.filter((p) => p.sentAt && localDay(p.sentAt, timeZone) === today).sort((a, b) => a.book - b.book || a.pageNumber - b.pageNumber);
  let right = 0, scored = 0, marking = 0;
  for (const p of pages) {
    if (p.marks) { right += p.marks.right; scored += p.marks.scored; }
    if (!p.marks?.complete) marking++;
  }
  return { pages, right, scored, marking };
}

export function scoreLine(name: string, today: { right: number; scored: number; marking: number }): string | null {
  if (!today.scored) return null;
  const still = today.marking ? ` · ${today.marking === 1 ? "1 page" : `${today.marking} pages`} still marking` : "";
  return `${name} got ${today.right} of ${today.scored} right on today's pages${still}`;
}

export const retakeLine = (n: number) => (n === 1 ? "1 page needs another photo" : `${n} pages need another photo`);
