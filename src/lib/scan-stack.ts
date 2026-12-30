import { WHOLE_PAGE_GOOD_LIGHT } from "@/lib/scan-refusal-copy";
import type { RetakeCause } from "@/lib/scan-retake-cause";
import type { PhotoCheckView } from "@/lib/scan-photo-check-text";
import type { ScanRefusal } from "@/lib/scan-crops";

export type CheckState = "none" | "checking" | "ready" | "refused" | "unavailable";

export type UploadRefusal = "qr" | "page" | "duplicate" | "flat" | "image" | "size" | "frequency" | "daily" | "quota" | "unavailable";

export type StackReason = ScanRefusal | UploadRefusal;

export interface StackPhoto {
  id: string;
  pageId: string;
  workbookId: string;
  book: number;
  pageNumber: number;
  state: "pending" | "saved";
  check: CheckState;
  reason: ScanRefusal | null;
  retakeCause?: RetakeCause;
  teamReview?: boolean;
  manualSend?: boolean;
  sentAt: string | null;
  createdAt: string;
  marks?: PageMarks | null;
  photoCheck?: PhotoCheckView;
  photoCheckRequired?: boolean;
  checkFailed?: boolean;
}

export interface KeptPhoto { photoId: string; child: string; pageId: string; workbookId: string; book: number; pageNumber: number; owner?: string }

export interface PageMarks { right: number; scored: number; total: number; toPractise: number; waiting: number; complete: boolean;
  unfinished?: boolean;
  automaticPending?: number }

export interface StackUpload {
  key: string;
  status: "waiting" | "uploading" | "uploaded" | "refused";
  target?: { photoId: string; pageId: string; workbookId: string; pageNumber: number; day: string | null };
  uploadedId?: string;
  reservation?: string;
  reason?: UploadRefusal;
  retakeCause?: RetakeCause;
  held?: boolean;
  page?: number;
  replaceable?: string;
  kept?: KeptPhoto;
}

export interface DayPage {
  id: string;
  workbookId: string;
  book: number;
  pageNumber: number;
  day: string;
  pageOfDay: number;
  pagesInDay: number;
  name: string | null;
  required?: boolean;
}

const PAGE_KIND_NAMES: Readonly<Record<string, string>> = {
  "warm-up": "Warm-up", "remember-these": "Review", "new-idea": "New idea", practice: "Practice", "practice-2": "Practice",
  "word-problems": "Word problems", "math-in-the-world": "Math in the world", "unit-b": "Practice",
  "remember-these-mixed-set": "Mixed review", "friday-5": "Friday 5", challenge: "Challenge",
  "show-what-you-know": "Show what you know", "level-test": "Level test",
};
export const pageKindName = (type: string | null | undefined): string | null => (type && Object.hasOwn(PAGE_KIND_NAMES, type) ? PAGE_KIND_NAMES[type] : null);

export type GuideStatus = "done" | "retake" | "todo";

export interface GuidePage {
  pageId: string;
  title: string;
  status: GuideStatus;
}

export interface StackGuide {
  day: string;
  next: GuidePage | null;
  pages: GuidePage[];
  stillText: string;
}

export type TileStatus = "adding" | "waiting" | "checking" | "ready" | "saved" | "refused" | "unavailable" | "sent";

export interface StackTile {
  pageId?: string;
  retake?: boolean;
  key: string;
  photoId: string | null;
  uploadKey: string | null;
  label: string;
  title: string;
  status: TileStatus;
  reason: string | null;
  retakeCause?: RetakeCause;
  refusal: StackReason | null;
  hint?: "room" | "offline";
  replaceable?: string;
}

export interface StackDay {
  key: string;
  label: string;
  tiles: StackTile[];
  missing: number[];
  missingText: string | null;
}

export interface Stack {
  refused: StackTile[];
  duplicates: StackTile[];
  adding: number;
  waiting: number;
  held: number;
  addingTiles: StackTile[];
  days: StackDay[];
  sent: StackTile[];
  readyIds: string[];
  counts: { photos: number; ready: number; refused: number; checking: number };
  one: StackTile | null;
  guide: StackGuide | null;
}

export function dayPages(pages: readonly { id: string; workbookId: string; book: number; pageNumber: number; day: string | null; type?: string | null; required?: boolean }[]): DayPage[] {
  const byDay = new Map<string, typeof pages[number][]>();
  for (const p of pages) {
    if (!p.day) continue;
    const key = `${p.workbookId}|${p.day}`;
    byDay.set(key, [...(byDay.get(key) ?? []), p]);
  }
  const out: DayPage[] = [];
  for (const group of byDay.values()) {
    const sorted = [...group].sort((a, b) => a.pageNumber - b.pageNumber);
    sorted.forEach((p, i) => out.push({ id: p.id, workbookId: p.workbookId, book: p.book, pageNumber: p.pageNumber, day: p.day!, pageOfDay: i + 1, pagesInDay: sorted.length, name: pageKindName(p.type), ...(p.required ? { required: true } : {}) }));
  }
  return out.sort((a, b) => a.book - b.book || a.pageNumber - b.pageNumber);
}

const LINE_UP = { short: "Hold closer", title: "We could not line up this photo with the page.", action: "Hold the phone closer so the page fills the photo, and tilt it away from the light." };

const UNKNOWN_PAGE = { short: null, title: "We couldn't tell which page this is.", action: "Take the photo again with the whole page in view, including the small code in the bottom-left corner." };
const unknownPage = (reason: StackReason) => reason === "qr" || reason === "qr-mismatch";

const REFUSALS: Record<StackReason, { short: string | null; title: string; action: string }> = {
  "marks-missing": LINE_UP,
  "marks-inconsistent": LINE_UP,
  "page-mismatch": LINE_UP,
  "orientation-unclear": { short: "Turned", title: "We cannot tell which way up this page is.", action: "Hold the page upright. Then take another photo." },
  "ambiguous-page": { short: "More than one page", title: "We cannot tell which page this photo is of.", action: "Fold the book back or take the page out, so only one page shows and fills the photo." },
  "corner-covered": { short: "Corner covered", title: "Something covers a corner of the page.", action: "Move your hand and anything on the page out of the way, so the whole page shows. Then take another photo." },
  retake: { short: "Not straight", title: "We could not line up this page closely enough to check it.", action: "Take the photo again, straight on, with the whole page flat and in view." },
  "qr-mismatch": UNKNOWN_PAGE,
  "another-page": { short: "Another page", title: "Part of this photo looks like a different page.", action: "Take a photo of this page on its own, flat, with nothing on top of it." },
  faint: { short: "Hard to read", title: "Part of the page is too bright, faint or covered to read.", action: "Use even light without the flash, and keep fingers and objects off the page. Then take another photo." },
  "check-timeout": { short: "Not checked yet", title: "We couldn't check this page right now.", action: "Try again in a minute." },
  "printed-page-changed": { short: "Cannot check", title: "We cannot line up this photo with the printed page.", action: WHOLE_PAGE_GOOD_LIGHT },
  failed: { short: "Cannot check", title: "We cannot line up this photo with the printed page.", action: WHOLE_PAGE_GOOD_LIGHT },
  qr: UNKNOWN_PAGE,
  page: { short: "Cannot add", title: "We cannot add this page to your scans.", action: "Take a photo of a page from a workbook you scan here." },
  flat: { short: "Couldn't line up photo", title: "We couldn't line up the new photo.", action: "We kept your earlier photo. If you try again, show one whole page with its code in view." },
  duplicate: { short: "Already scanned", title: "This page is already scanned.", action: "We kept its first photo." },
  image: { short: "Cannot open", title: "We cannot open this photo.", action: "Choose a JPG, PNG or WebP photo of one page." },
  size: { short: "Too large", title: "This photo is too large.", action: "Choose a photo smaller than 20 MB." },
  frequency: { short: "Too many photos", title: "You have sent many photos in the last 10 minutes.", action: "Wait a few minutes. Then try again." },
  daily: { short: "Today's limit", title: "You've reached today's photo limit.", action: "You can scan more tomorrow." },
  quota: { short: "Storage full", title: "Your family's photo storage is full.", action: "Delete older photos. Then try again." },
  unavailable: { short: "Not sent", title: "We could not send this photo.", action: "Check your connection. Then try again." },
};

export const refusalCopy = (reason: StackReason) => REFUSALS[reason] ?? REFUSALS.failed;

export const listed = (n: readonly number[]) => (n.length < 2 ? `${n[0]}` : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`);

type Built = { photo: StackPhoto; tile: StackTile }[];

function guideOf(o: { photos: readonly StackPhoto[]; pages: readonly DayPage[] }, tiles: Built, dayLabel: (p: DayPage) => string, pageLabel: (p: DayPage) => string): StackGuide | null {
  const pageById = new Map(o.pages.map((p) => [p.id, p]));
  const order = new Map(o.pages.map((p, i) => [p.id, i]));
  const open = tiles.filter((t) => t.tile.status !== "sent" && pageById.has(t.photo.pageId));
  const book = [...open].sort((a, b) => b.photo.createdAt.localeCompare(a.photo.createdAt))[0]?.photo.workbookId;
  const current = open.filter((t) => t.photo.workbookId === book).sort((a, b) => order.get(b.photo.pageId)! - order.get(a.photo.pageId)!)[0];
  const anchor = current && pageById.get(current.photo.pageId);
  if (!anchor) return null;
  const standing = new Map(tiles.map((t) => [t.photo.pageId, t.tile.status === "refused" ? "retake" as const : "done" as const]));
  const pages = o.pages.filter((p) => p.workbookId === anchor.workbookId && p.day === anchor.day).map((p): GuidePage => {
    const where = pageLabel(p);
    return { pageId: p.id, title: p.name ? `${where}, ${p.name}` : where, status: standing.get(p.id) ?? "todo" };
  });
  const left = pages.filter((p) => p.status !== "done").length;
  const day = dayLabel(anchor);
  const stillText = left ? `${left === 1 ? "1 page" : `${left} pages`} left in ${day}.` : `All pages of ${day} are scanned.`;
  return { day, stillText, next: pages.find((p) => p.status === "todo") ?? null, pages };
}

export function replacementVerdict(upload: StackUpload, photos: readonly StackPhoto[], checks: boolean): StackPhoto | null {
  const photo = upload.uploadedId ? photos.find((p) => p.id === upload.uploadedId) : undefined;
  if (!photo) return null;
  if (!upload.target) return photo;
  if (photo.state === "pending" || photo.checkFailed) return null;
  if (checks && (photo.check === "checking" || photoCheckPending(photo))) return null;
  return photo;
}

export function photoCheckPending(photo: Pick<StackPhoto, "check" | "sentAt" | "photoCheck" | "photoCheckRequired">): boolean {
  return photo.check === "ready" && !photo.sentAt && (photo.photoCheck?.state === "pending" || (photo.photoCheckRequired === true && !photo.photoCheck));
}

export function scanPollDelay(unchangedMs: number, automatic: boolean): number {
  if (!automatic) return 30_000;
  return unchangedMs < 10_000 ? 2000 : Math.min(30_000, 5000 * 2 ** Math.floor((unchangedMs - 10_000) / 10_000));
}

export function scanWorkPending(o: { photos: readonly StackPhoto[]; uploads: readonly StackUpload[]; checks: boolean; marking: boolean }): boolean {
  return o.uploads.some((u) => u.status !== "refused" && !replacementVerdict(u, o.photos, o.checks) && !o.photos.some((p) => p.id === u.uploadedId && p.checkFailed)) || o.photos.some((p) =>
    !p.checkFailed && (p.state === "pending" || (o.checks && (p.check === "checking" || photoCheckPending(p))) ||
      (o.marking && p.sentAt && !p.marks?.complete && !p.marks?.unfinished)));
}

export function buildStack(o: { photos: readonly StackPhoto[]; uploads: readonly StackUpload[]; pages: readonly DayPage[]; checks: boolean; offline?: boolean }): Stack {
  const pageById = new Map(o.pages.map((p) => [p.id, p]));
  const books = new Set(o.photos.map((p) => p.workbookId));
  const dayLabel = (p: DayPage) => (books.size > 1 ? `Workbook ${p.book}, ${p.day}` : p.day);
  const pageLabel = (p: DayPage) => `Page ${p.pageNumber}, ${dayLabel(p)}`;
  const fullLabel = (photo: StackPhoto) => {
    const page = pageById.get(photo.pageId);
    return page ? pageLabel(page) : `Page ${photo.pageNumber}`;
  };

  const tileOf = (photo: StackPhoto): StackTile => {
    const page = pageById.get(photo.pageId);
    const base = { key: photo.id, photoId: photo.id, uploadKey: null, label: page ? `Page ${page.pageNumber}` : fullLabel(photo), title: fullLabel(photo), reason: null, refusal: null };
    if (photo.checkFailed) return { ...base, status: "refused", reason: "Not checked yet", refusal: "check-timeout" };
    if (photo.sentAt && photo.state === "saved" && o.checks && photo.check === "ready") return { ...base, label: fullLabel(photo), status: "sent" };
    if (photo.state === "pending" || (o.checks && photoCheckPending(photo))) return { ...base, status: "checking" };
    if (!o.checks || photo.check === "none") return { ...base, status: "saved" };
    if (photo.check === "refused") {
      const reason = photo.reason ?? "failed";
      const label = unknownPage(reason) ? "Unknown page" : fullLabel(photo);
      return { ...base, label, title: unknownPage(reason) ? label : base.title, status: "refused", reason: refusalCopy(reason).short, refusal: reason, ...(reason === "retake" && photo.retakeCause ? { retakeCause: photo.retakeCause } : {}) };
    }
    if (photo.check === "unavailable") return { ...base, status: "unavailable", reason: "Cannot be checked" };
    return { ...base, status: photo.check === "ready" ? "ready" : "checking" };
  };

  const activeUploads = o.uploads.filter((u) => !replacementVerdict(u, o.photos, o.checks));
  const replacements = activeUploads.filter((u) => u.target && !(u.status === "refused" && u.reason === "duplicate"));
  const hidden = new Set(replacements.flatMap((u) => [u.target!.photoId, u.uploadedId ?? u.reservation].filter(Boolean)));
  const visiblePhotos = o.photos.filter((p) => !hidden.has(p.id));
  const replacementTile = (u: StackUpload): StackTile => {
    const target = u.target!;
    const actual = o.photos.find((p) => p.id === (u.uploadedId ?? u.reservation));
    const failed = u.status === "refused" || actual?.checkFailed;
    const refusal = actual?.checkFailed ? "check-timeout" : failed ? u.reason ?? "unavailable" : null;
    const label = `Page ${target.pageNumber}`;
    return { key: u.key, photoId: actual?.checkFailed ? actual.id : null, uploadKey: u.key, pageId: target.pageId, retake: true,
      label, title: `${label}${target.day ? `, ${target.day}` : ""}`, status: failed ? "refused" : "checking",
      reason: refusal ? refusalCopy(refusal).short : `Checking page ${target.pageNumber}…`, refusal, ...(failed && u.retakeCause ? { retakeCause: u.retakeCause } : {}) };
  };
  const ordered = [...visiblePhotos].sort((a, b) => a.book - b.book || a.pageNumber - b.pageNumber);
  const tiles = ordered.map((photo) => ({ photo, tile: tileOf(photo) }));

  const waitsForConnection = (u: StackUpload) => Boolean(o.offline) && u.status === "refused" && (u.reason ?? "unavailable") === "unavailable";
  const isDuplicate = (u: StackUpload) => u.status === "refused" && u.reason === "duplicate";
  const duplicates: StackTile[] = activeUploads.filter(isDuplicate).map((u) => {
    const label = u.page ? `Page ${u.page}` : "This page";
    return { key: u.key, photoId: null, uploadKey: u.key, label, title: label, status: "refused", reason: refusalCopy("duplicate").short, refusal: "duplicate", ...(u.replaceable ? { replaceable: u.replaceable } : {}) };
  });
  const refusedUploads: StackTile[] = activeUploads.filter((u) => !u.target && u.status === "refused" && !waitsForConnection(u) && !isDuplicate(u)).map((u) => {
    const reason = u.reason ?? "unavailable", label = u.kept ? `Page ${u.kept.pageNumber}` : "Unknown page";
    return { key: u.key, photoId: null, uploadKey: u.key, label, title: u.kept?.owner ? `${label}, ${u.kept.owner}` : label, status: "refused", reason: refusalCopy(reason).short, refusal: reason, ...(u.retakeCause ? { retakeCause: u.retakeCause } : {}) };
  });
  const addingTiles: StackTile[] = activeUploads.filter((u) => !u.target && (u.status !== "refused" || waitsForConnection(u)))
    .map((u): StackTile => waitsForConnection(u)
      ? { key: u.key, photoId: null, uploadKey: u.key, label: "New photo", title: "New photo", status: "waiting", reason: "Waiting for connection", refusal: null, hint: "offline" }
      : { key: u.key, photoId: null, uploadKey: u.key, label: "New photo", title: "New photo", status: u.status === "uploading" && !u.held ? "adding" : "waiting",
        reason: null, refusal: null, ...(u.held ? { hint: "room" as const } : {}) });

  addingTiles.push(...replacements.filter((u) => u.status !== "refused" && !o.photos.find((p) => p.id === (u.uploadedId ?? u.reservation))?.checkFailed).map(replacementTile));

  const refused = [
    ...tiles.filter((t) => t.tile.status === "refused").sort((a, b) => a.photo.createdAt.localeCompare(b.photo.createdAt)).map((t) => t.tile),
    ...refusedUploads,
    ...replacements.filter((u) => u.status === "refused" || o.photos.find((p) => p.id === (u.uploadedId ?? u.reservation))?.checkFailed).map(replacementTile),
  ];

  const photographed = new Set([...visiblePhotos.map((p) => p.pageId), ...replacements.map((u) => u.target!.pageId)]);
  const days: StackDay[] = [];
  const dayOf = new Map<string, StackDay>();
  for (const { photo, tile } of tiles) {
    if (tile.status === "refused" || tile.status === "sent") continue;
    const page = pageById.get(photo.pageId);
    const key = page ? `${page.workbookId}|${page.day}` : `${photo.workbookId}|none`;
    let day = dayOf.get(key);
    if (!day) {
      const missing = page ? o.pages.filter((p) => p.workbookId === page.workbookId && p.day === page.day && !photographed.has(p.id)).map((p) => p.pageNumber) : [];
      day = { key, label: page ? dayLabel(page) : `Workbook ${photo.book}`, tiles: [], missing, missingText: missing.length ? `No photo yet: page${missing.length > 1 ? "s" : ""} ${listed(missing)}` : null };
      dayOf.set(key, day);
      days.push(day);
    }
    day.tiles.push(tile);
  }

  const sent = tiles.filter((t) => t.tile.status === "sent").map((t) => t.tile);
  const ready = tiles.filter((t) => t.tile.status === "ready");
  const checking = addingTiles.length + tiles.filter((t) => t.tile.status === "checking").length;
  const open = [...refused, ...addingTiles, ...days.flatMap((d) => d.tiles)];
  return {
    refused, duplicates, adding: addingTiles.length, addingTiles, days, sent,
    waiting: addingTiles.filter((t) => t.status === "waiting").length,
    held: o.uploads.filter((u) => u.status !== "refused" && u.held).length,
    readyIds: ready.map((t) => t.photo.id),
    counts: { photos: visiblePhotos.length - sent.length + activeUploads.length - duplicates.length, ready: ready.length, refused: refused.length, checking },
    guide: guideOf(o, tiles, dayLabel, pageLabel),
    one: open.length === 1 && open[0].photoId && open[0].status !== "refused" ? open[0] : null,
  };
}

export const duplicateNote = (t: StackTile) => `${t.label} is already scanned.`;

export function spreadNote(pages: readonly number[]): string | null {
  if (!pages.length) return null;
  const list = pages.length === 1 ? `Page ${pages[0]}` : `Pages ${pages.slice(0, -1).join(", ")} and ${pages[pages.length - 1]}`;
  return `${list} ${pages.length === 1 ? "was" : "were"} in a photo of two pages, but we could not keep ${pages.length === 1 ? "it" : "them"}. Take a photo of ${pages.length === 1 ? "that page" : "each"} on its own.`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function stackSummary(stack: Stack, checks: boolean): string {
  if (!stack.counts.photos && stack.sent.length) return "";
  const photos = plural(stack.counts.photos, "photo", "photos");
  if (!checks) return `${photos} saved.`;
  const ready = stack.counts.ready;
  if (!ready) return `${photos}. No pages are ready to send yet.`;
  return `${photos}. ${ready === 1 ? "1 page is" : `${ready} pages are`} ready to send.`;
}

export function sendLabel(ready: number): string {
  if (ready === 1) return "Send this page for marking";
  if (ready === 0) return "Send pages for marking";
  return `Send ${ready} pages for marking`;
}

export function addingCount(stack: Stack): string {
  const sending = stack.adding - stack.waiting;
  if (!sending) return `${plural(stack.waiting, "photo", "photos")} waiting`;
  return `Sending ${plural(sending, "photo", "photos")}${stack.waiting ? `, ${stack.waiting} waiting` : ""}`;
}

export function roomNote(stack: Stack): string | null {
  if (!stack.held) return null;
  const keep = stack.held === 1 ? "The waiting photo keeps its place" : "The waiting photos keep their place";
  if (stack.counts.ready) return `There is no room for more photos yet. Send these pages for marking first, then add more. ${keep}.`;
  return `There is no room for more photos yet. ${keep} and ${stack.held === 1 ? "goes" : "go"} when there is room.`;
}
