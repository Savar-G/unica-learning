import { describe, expect, it } from "vitest";
import { buildStack, dayPages, type PageMarks, type StackPhoto, type StackUpload } from "@/lib/scan-stack";
import { dayStrip, pageScore, scoreLine, todaysPages } from "@/lib/scan-day-strip";

const pages = dayPages([3, 4, 5, 6, 7].map((n) => ({ id: `p${n}`, workbookId: "book", book: 1, pageNumber: n, day: n < 6 ? "Day 1" : "Day 2", type: "practice" })));
const full: PageMarks = { right: 7, scored: 8, total: 8, toPractise: 1, waiting: 0, complete: true };
const photo = (pageId: string, fields: Partial<StackPhoto> = {}): StackPhoto => ({
  id: `ph-${pageId}`, pageId, workbookId: "book", book: 1, pageNumber: Number(pageId.slice(1)), state: "saved", check: "ready", reason: null, sentAt: null, createdAt: "2026-11-14T10:00:00Z", ...fields,
});
const strip = (photos: StackPhoto[], marking = true) => {
  const stack = buildStack({ photos, uploads: [], pages, checks: true });
  return dayStrip({ photos, pages, tiles: [...stack.refused, ...stack.days.flatMap((d) => d.tiles), ...stack.sent], marking });
};

it("shows the newest book's first day, every page to scan, before the first photo", () => {
  const s = strip([])!;
  expect(s.day).toBe("Day 1");
  expect(s.tiles.map((t) => t.label)).toEqual(["Page 3, still to scan", "Page 4, still to scan", "Page 5, still to scan"]);
  expect(s.countText).toBe("0 of 3 pages scanned");
  expect(dayStrip({ photos: [], pages: [], tiles: [], marking: true })).toBeNull();
});

it("gives each page its own state, and counts scanned and marked pages apart", () => {
  const s = strip([
    photo("p3", { sentAt: "2026-11-14T10:01:00Z", marks: full }),
    photo("p4", { sentAt: "2026-11-14T10:01:00Z", marks: { ...full, complete: false, scored: 0, right: 0 } }),
    photo("p5", { check: "refused", reason: "marks-missing" }),
  ])!;
  expect(s.tiles.map((t) => t.state)).toEqual(["marked", "marking", "retake"]);
  expect(s.countText).toBe("2 of 3 pages scanned, 1 marked");
  expect(s.complete).toBe(false);
});

it("does not say marking when a page looks unfinished or only waits for our team", () => {
  const sentAt = "2026-11-14T10:01:00Z";
  const s = strip([
    photo("p3", { sentAt, marks: full }),
    photo("p4", { sentAt, marks: { ...full, complete: false, scored: 6, waiting: 2, automaticPending: 0 } }),
    photo("p5", { sentAt, marks: { ...full, complete: false, scored: 0, right: 0, waiting: 8, automaticPending: 8, unfinished: true } }),
  ])!;
  expect(s.tiles.map((t) => t.state)).toEqual(["marked", "team", "unfinished"]);
  expect([s.countText, s.complete]).toEqual(["2 of 3 pages scanned, 1 marked", false]);
});

it("lets a day finish while our team still checks a page, since the parent has nothing left to do", () => {
  const sentAt = "2026-11-14T10:01:00Z";
  const s = strip([photo("p3", { sentAt, marks: full }), photo("p4", { sentAt, marks: full }), photo("p5", { sentAt, marks: { ...full, complete: false, scored: 6, waiting: 2, automaticPending: 0 } })])!;
  expect([s.complete, s.nextDay, s.countText]).toEqual([true, "Day 2", "3 of 3 pages scanned, 2 marked"]);
});

it("shows a refused photo as with our team once the parent sent it there", () => {
  const photos = [photo("p3", { check: "refused", reason: "faint" })];
  const stack = buildStack({ photos, uploads: [], pages, checks: true });
  const at = (withTeam?: Set<string>) => dayStrip({ photos, pages, tiles: stack.refused, marking: true, withTeam })!.tiles[0].state;
  expect([at(), at(new Set(["ph-p3"]))]).toEqual(["retake", "team"]);
});

it("follows the latest page scanned in book order, in any order, and names the next day once a day is done", () => {
  const sent = { sentAt: "2026-11-14T10:01:00Z", marks: full };
  const s = strip([photo("p6", { createdAt: "2026-11-14T09:00:00Z" }), photo("p3", sent)])!;
  expect(s.day).toBe("Day 2");
  const done = strip([photo("p3", sent), photo("p4", sent), photo("p5", sent)])!;
  expect([done.day, done.complete, done.nextDay, done.allDone]).toEqual(["Day 1", true, "Day 2", false]);
  const last = strip([photo("p6", sent), photo("p7", sent)])!;
  expect([last.complete, last.allDone]).toEqual([true, false]);
  const wholeBook = strip(pages.map((p) => photo(p.id, sent)))!;
  expect(wholeBook.allDone).toBe(true);
});

it("counts scanned pages when marking is not open", () => {
  const s = strip([photo("p3"), photo("p4", { check: "refused", reason: "faint" })], false)!;
  expect(s.countText).toBe("1 of 3 pages scanned");
});

it("words a page's score and the day's score", () => {
  expect(pageScore(full)).toBe("7 of 8, 1 to practise");
  expect(pageScore({ ...full, right: 8, toPractise: 0 })).toBe("8 of 8");
  expect(pageScore({ ...full, complete: false, scored: 5, right: 4, waiting: 3 })).toBe("4 of 5 so far, 3 still marking");
  expect(pageScore({ ...full, complete: false, scored: 5, right: 4, waiting: 3, automaticPending: 0 })).toBe("4 of 5 so far, our team is checking 3 answers");
  expect(pageScore({ ...full, complete: false, scored: 0, right: 0, waiting: 1, automaticPending: 0 })).toBe("Our team is checking 1 answer");
  expect(pageScore(null)).toBe("Marking…");
  expect(pageScore({ ...full, complete: false, scored: 0, right: 0, toPractise: 0, waiting: 8, unfinished: true })).toBe("Looks unfinished: scan it when it's done");
  const now = Date.parse("2026-11-14T12:00:00Z");
  const today = todaysPages([photo("p3", { sentAt: "2026-11-14T11:00:00Z", marks: full }), photo("p4", { sentAt: "2026-11-14T11:00:00Z", marks: { ...full, right: 10, scored: 11, total: 11, complete: true } }), photo("p5", { sentAt: "2026-11-01T11:00:00Z", marks: full })], now);
  expect(today.pages).toHaveLength(2);
  expect(scoreLine("Danyal", today)).toBe("Danyal got 17 of 19 right on today's pages");
  expect(scoreLine("Danyal", { right: 4, scored: 5, marking: 0, team: 1 })).toBe("Danyal got 4 of 5 right on today's pages, our team is checking 1 page");
  expect(scoreLine("Danyal", { right: 0, scored: 0, marking: 1 })).toBeNull();
});


it("groups today's pages by the family zone, including its dated Pacific override", () => {
  const photos = [photo("p3", { sentAt: "2026-11-14T06:30:00Z", marks: full }), photo("p4", { sentAt: "2026-11-14T07:30:00Z", marks: full })];
  const now = Date.parse("2026-11-14T08:00:00Z");
  expect(todaysPages(photos, now, "America/Vancouver").pages.map((p) => p.pageId)).toEqual(["p4"]);
  expect(todaysPages(photos, now, "America/Toronto").pages.map((p) => p.pageId)).toEqual(["p3", "p4"]);
});

it("does not call a day done while a checked page is unsent, when marking is not open", () => {
  const sent = { sentAt: "2026-11-14T10:01:00Z" };
  expect(strip([photo("p3", sent), photo("p4", sent), photo("p5")], false)!.complete).toBe(false);
  expect(strip([photo("p3", sent), photo("p4", sent), photo("p5", sent)], false)!.complete).toBe(true);
});

it("tells a screen reader a page held here is not sent yet, apart from a sent page (F9)", () => {
  const s = strip([photo("p3", { sentAt: "2026-11-14T10:01:00Z" }), photo("p4")], false)!;
  expect(s.tiles.slice(0, 2).map((t) => [t.state, t.label])).toEqual([["sent", "Page 3, sent for marking"], ["ready", "Page 4, ready, not sent yet"]]);
});

it("steps back to an earlier day of the same book with its own states and marks, never before Day 1 (2026-11-14)", () => {
  const sent = { sentAt: "2026-11-14T10:01:00Z", marks: full };
  const photos = [photo("p3", sent), photo("p4", sent), photo("p5", sent), photo("p6", { createdAt: "2026-11-14T11:00:00Z" })];
  const stack = buildStack({ photos, uploads: [], pages, checks: true });
  const at = (back: number) => dayStrip({ photos, pages, tiles: [...stack.refused, ...stack.days.flatMap((d) => d.tiles), ...stack.sent], marking: true, back })!;
  expect([at(0).day, at(0).back, at(0).hasPrevious]).toEqual(["Day 2", 0, true]);
  const earlier = at(1);
  expect([earlier.day, earlier.back, earlier.hasPrevious, earlier.countText, earlier.complete]).toEqual(["Day 1", 1, false, "3 of 3 pages marked", true]);
  expect(earlier.tiles.map((t) => t.state)).toEqual(["marked", "marked", "marked"]);
  expect([earlier.nextDay, earlier.allDone]).toEqual([null, false]);
  expect([at(5).day, at(5).back]).toEqual(["Day 1", 1]);
  expect([at(-2).day, at(-2).back]).toEqual(["Day 2", 0]);
});

it("keeps a retake on its original day even after its old photo leaves the listing", () => {
  const uploads = [{ key: "local:retake", status: "uploading" as const, target: { photoId: "old", pageId: "p7", pageNumber: 7, workbookId: "book", day: "Day 2" } }];
  const stack = buildStack({ photos: [photo("p3")], uploads, pages, checks: true });
  const result = dayStrip({ photos: [photo("p3")], pages, tiles: [...stack.addingTiles, ...stack.days.flatMap((d) => d.tiles)], marking: true })!;
  expect(result.day).toBe("Day 2");
  expect(result.tiles.find((t) => t.pageId === "p7")).toMatchObject({ state: "checking", tileKey: "local:retake", label: "Checking page 7…" });
});

describe("earlier pages with no photo", () => {
  const sent = { sentAt: "2026-11-14T10:01:00Z", marks: full };
  const days = [["Day 1", 3, 4, 5], ["Day 2", 6, 7], ["Day 3", 8, 9, 10], ["Extra practice", 11], ["Day 4", 12, 13]] as const;
  const book = (id: string, number: number) => days.flatMap(([day, ...numbers]) => numbers.map((n) => ({ id: `${id}${n}`, workbookId: id, book: number, pageNumber: n, day, type: "practice", required: n !== 10 && day !== "Extra practice" })));
  const notScannable = [1, 2, 14].map((n) => ({ id: `a${n}`, workbookId: "a", book: 1, pageNumber: n, day: null, type: "cover" }));
  const bookPages = dayPages([...notScannable, ...book("a", 1), ...book("b", 2)]);
  const at = (photos: StackPhoto[], scanned: string[] | null = [], o: { withTeam?: Set<string>; uploads?: StackUpload[]; back?: number } = {}) => {
    const stack = buildStack({ photos, uploads: o.uploads ?? [], pages: bookPages, checks: true });
    const tiles = [...stack.refused, ...stack.addingTiles, ...stack.days.flatMap((d) => d.tiles), ...stack.sent];
    return dayStrip({ photos, pages: bookPages, tiles, marking: true, back: o.back, withTeam: o.withTeam, scanned: scanned && new Set(scanned) })!;
  };
  const a = (n: number, fields: Partial<StackPhoto> = {}) => photo(`a${n}`, { id: `ph-a${n}`, workbookId: "a", ...fields });

  it("lists partial and wholly skipped days before the furthest page, and nothing after it", () => {
    const s = at([a(9, sent), a(3, sent), a(5, sent)]);
    expect(s.gaps).toEqual([{ day: "Day 1", back: 2, pages: [4] }, { day: "Day 2", back: 1, pages: [6, 7] }, { day: "Day 3", back: 0, pages: [8] }]);
    for (const gap of s.gaps) expect(at([a(9, sent), a(3, sent), a(5, sent)], [], { back: gap.back }).day).toBe(gap.day);
  });

  it("never counts a book nobody started, a page the book does not require or a page without a day", () => {
    expect(at([]).gaps).toEqual([]);
    expect(at([a(3)]).gaps).toEqual([]);
    expect(at([a(12)], [3, 4, 5, 6, 7, 8, 9].map((n) => `a${n}`)).gaps).toEqual([]);
  });

  it("keeps to the book being scanned", () => {
    const s = at([a(9, sent), photo("b4", { id: "ph-b4", workbookId: "b", book: 2, ...sent })]);
    expect([s.workbookId, s.gaps]).toEqual(["b", [{ day: "Day 1", back: 0, pages: [3] }]]);
  });

  it("leaves out every page that has a photo, whatever its state, and one the team holds", () => {
    const uploads: StackUpload[] = [{ key: "local:retake", status: "uploading", target: { photoId: "gone", pageId: "a8", pageNumber: 8, workbookId: "a", day: "Day 3" } }];
    const photos = [a(3, { check: "checking" }), a(4, { check: "refused", reason: "faint" }), a(5, { state: "pending" }), a(6, { sentAt: sent.sentAt, marks: null }), a(7, { check: "unavailable" }), a(9)];
    expect(at(photos, [], { withTeam: new Set(["ph-a4"]), uploads }).gaps).toEqual([]);
  });

  it("trusts pages scanned before the photos it can still list, and says nothing when that is unknown", () => {
    const s = at([a(9, sent)], ["a3", "a4", "a5", "a6", "a12"], { back: 3 });
    expect(s.gaps).toEqual([{ day: "Day 2", back: 3, pages: [7] }, { day: "Day 3", back: 2, pages: [8] }]);
    expect(s.tiles.map((t) => [t.state, t.label])).toEqual([["scanned", "Page 6, already scanned"], ["todo", "Page 7, still to scan"]]);
    expect(at([], ["a3", "a4", "a5"])).toMatchObject({ day: "Day 1", complete: true, nextDay: "Day 2", gaps: [] });
    expect(at([a(9, sent)], null).gaps).toEqual([]);
  });
});
