import { localDay, PACIFIC_ZONE, type FamilyZone } from "@/lib/family-time";
import { dayNumber } from "@/lib/parent-week";
import type { DayPage, PageMarks, StackPhoto, StackTile } from "@/lib/scan-stack";

export type StripState = "marked" | "marking" | "team" | "unfinished" | "sent" | "ready" | "checking" | "saved" | "scanned" | "retake" | "todo";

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

export interface StripGap { day: string; back: number; pages: number[] }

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
  gaps: StripGap[];
}

const STATE_WORDS: Record<StripState, string> = {
  marked: "marked", marking: "marking", team: "our team is checking some answers", unfinished: "looks unfinished, scan it again when it's done", sent: "sent for marking", ready: "ready, not sent yet", checking: "checking",
  saved: "saved", scanned: "already scanned", retake: "needs another photo", todo: "still to scan",
};

export function markState(marks: PageMarks | null | undefined): "marked" | "marking" | "team" | "unfinished" {
  if (marks?.complete) return "marked";
  if (marks?.unfinished) return "unfinished";
  return marks && marks.waiting > 0 && marks.automaticPending === 0 ? "team" : "marking";
}

function stateOf(tile: StackTile | undefined, photo: StackPhoto | undefined, marking: boolean, withTeam?: ReadonlySet<string>): StripState {
  if (!tile) return "todo";
  if (tile.status === "sent") return marking ? markState(photo?.marks) : "sent";
  if (tile.status === "refused") return tile.photoId && withTeam?.has(tile.photoId) ? "team" : "retake";
  if (tile.status === "ready") return "ready";
  if (tile.status === "saved" || tile.status === "unavailable") return "saved";
  return "checking";
}

export function dayStrip(o: { photos: readonly StackPhoto[]; pages: readonly DayPage[]; tiles: readonly StackTile[]; marking: boolean; back?: number; withTeam?: ReadonlySet<string>; scanned?: ReadonlySet<string> | null }): DayStrip | null {
  if (!o.pages.length) return null;
  const order = new Map(o.pages.map((p, i) => [p.id, i]));
  const known = o.photos.filter((p) => order.has(p.pageId));
  const located = [...known, ...o.pages.filter((p) => o.scanned?.has(p.id)).map((p) => ({ pageId: p.id, workbookId: p.workbookId, book: p.book })), ...o.tiles.filter((t) => t.retake && t.pageId && order.has(t.pageId)).map((t) => {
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
  const bookTiles = inBook.map((p): StripTile & { day: string } => {
    const photo = photoOf.get(p.id);
    const tile = o.tiles.find((t) => t.retake && t.pageId === p.id) ?? (photo ? tileOf.get(photo.id) : undefined);
    const state = !tile && o.scanned?.has(p.id) ? "scanned" : stateOf(tile, photo, o.marking, o.withTeam);
    return { day: p.day, pageId: p.id, pageNumber: p.pageNumber, name: p.name, state, tileKey: tile?.key ?? null, photoId: photo?.id ?? null, marks: photo?.marks ?? null, label: tile?.retake && state === "checking" ? `Checking page ${p.pageNumber}…` : `Page ${p.pageNumber}, ${STATE_WORDS[state]}` };
  });
  const tiles = bookTiles.filter((t) => t.day === anchor.day);
  const earlier = o.scanned ? bookTiles.slice(0, inBook.indexOf(current)).filter((t) => t.state === "todo" && dayNumber(t.day) !== null) : [];
  const gaps = days.map((day, i) => ({ day, back: currentAt - i, pages: earlier.filter((t) => t.day === day).map((t) => t.pageNumber) })).filter((g) => g.pages.length);
  const scannedStates = (state: StripState) => state !== "todo" && state !== "retake" && state !== "unfinished";
  const settled = (state: StripState) => state === "marked" || state === "team" || state === "scanned" || (!o.marking && (state === "sent" || state === "saved"));
  const scanned = tiles.filter((t) => scannedStates(t.state)).length;
  const done = o.marking ? tiles.filter((t) => t.state === "marked").length : scanned;
  const complete = tiles.every((t) => settled(t.state));
  const pagesOf = (n: number, word: string) => `${n} of ${tiles.length} ${tiles.length === 1 ? "page" : "pages"} ${word}`;
  const next = back ? null : days[currentAt + 1] ?? null;
  return {
    workbookId: newestBook, day: anchor.day, tiles, done, total: tiles.length,
    countText: !o.marking || !done ? pagesOf(scanned, "scanned") : done === scanned ? pagesOf(done, "marked") : `${pagesOf(scanned, "scanned")}, ${done} marked`,
    back, hasPrevious: currentAt - back > 0, gaps,
    complete, nextDay: complete ? next : null, allDone: !back && complete && !next && bookTiles.every((t) => settled(t.state)),
  };
}

export function pageScore(marks: PageMarks | null | undefined): string {
  if (marks?.unfinished) return "Looks unfinished: scan it when it's done";
  const team = marks && markState(marks) === "team" ? `our team is checking ${marks.waiting === 1 ? "1 answer" : `${marks.waiting} answers`}` : null;
  if (team && !marks!.scored) return `${team[0].toUpperCase()}${team.slice(1)}`;
  if (!marks || (!marks.scored && !marks.complete)) return "Marking…";
  const practise = marks.toPractise ? `, ${marks.toPractise} to practise` : "";
  if (marks.complete) return `${marks.right} of ${marks.total}${practise}`;
  return `${marks.right} of ${marks.scored} so far, ${team ?? `${marks.waiting} still marking`}`;
}

export function todaysPages(photos: readonly StackPhoto[], now: number, timeZone: FamilyZone = PACIFIC_ZONE): { pages: StackPhoto[]; right: number; scored: number; marking: number; team: number } {
  const today = localDay(now, timeZone);
  const pages = photos.filter((p) => p.sentAt && localDay(p.sentAt, timeZone) === today).sort((a, b) => a.book - b.book || a.pageNumber - b.pageNumber);
  let right = 0, scored = 0, marking = 0, team = 0;
  for (const p of pages) {
    if (p.marks) { right += p.marks.right; scored += p.marks.scored; }
    const state = markState(p.marks);
    if (state === "marking") marking++;
    if (state === "team") team++;
  }
  return { pages, right, scored, marking, team };
}

export function scoreLine(name: string, today: { right: number; scored: number; marking: number; team?: number }): string | null {
  if (!today.scored) return null;
  const still = today.marking ? `, ${today.marking === 1 ? "1 page" : `${today.marking} pages`} still marking` : "";
  const team = today.team ? `, our team is checking ${today.team === 1 ? "1 page" : `${today.team} pages`}` : "";
  return `${name} got ${today.right} of ${today.scored} right on today's pages${still}${team}`;
}
