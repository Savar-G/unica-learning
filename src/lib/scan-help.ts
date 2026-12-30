import { useCallback, useState } from "react";
import type { HelpPage, ScanReviewOffer } from "@/lib/scan-manual-review-copy";
import { photoCheckPending, type DayPage, type StackPhoto, type StackTile, type StackUpload } from "@/lib/scan-stack";

export interface PhotoHelp { id: string; page: HelpPage | null }

const PHOTO_FAILED: readonly string[] = ["qr", "page", "flat", "image", "size"];

export const savedPhotoOf = (u: StackUpload) => u.kept ?? u.target;

export function placeUploads<U extends StackUpload>(uploads: readonly U[], photos: readonly StackPhoto[], pages: readonly DayPage[], child: string): U[] {
  return uploads.map((u) => {
    if (!u.kept) return u;
    const { child: owner, photoId, pageId, workbookId, pageNumber } = u.kept;
    const saved = photos.find((p) => p.id === photoId);
    const blurry = saved?.photoCheck?.state === "done" && saved.photoCheck.problem;
    const stands = saved && (saved.sentAt || (saved.check === "ready" && !photoCheckPending(saved) && !blurry));
    return { ...u, target: owner !== child || stands ? undefined : { photoId, pageId, workbookId, pageNumber, day: pages.find((p) => p.id === pageId)?.day ?? null } };
  });
}

export function photoHelp(tile: StackTile, uploads: readonly StackUpload[], photos: readonly StackPhoto[], child: string): PhotoHelp | null {
  if (tile.photoId) {
    const photo = photos.find((p) => p.id === tile.photoId);
    if (!photo || tile.refusal === "check-timeout") return null;
    return { id: photo.id, page: tile.title === "Unknown page" ? null : { book: photo.book, pageNumber: photo.pageNumber, childId: child } };
  }
  const upload = uploads.find((u) => u.key === tile.uploadKey);
  if (upload?.status !== "refused" || !PHOTO_FAILED.includes(upload.reason ?? "")) return null;
  const { kept } = upload;
  return kept ? { id: kept.photoId, page: { book: kept.book, pageNumber: kept.pageNumber, childId: kept.child } }
    : { id: upload.reservation ?? upload.key.replace("local:", ""), page: null };
}

export function pageOffers(photos: readonly StackPhoto[], offers: readonly ScanReviewOffer[]): Map<string, ScanReviewOffer> {
  const found = new Map<string, ScanReviewOffer>();
  for (const offer of offers) {
    if (offer.placed || offer.page_number === null) continue;
    const saved = photos.filter((p) => !p.sentAt && p.check === "refused" && p.pageNumber === offer.page_number);
    if (saved.length === 1) found.set(saved[0].id, offer);
  }
  return found;
}

export function withoutReplaced<L extends { photos: StackPhoto[]; reviewOffers?: ScanReviewOffer[] }>(listing: L, replaced: ReadonlySet<string>): L {
  if (!listing.photos.some((p) => replaced.has(p.id))) return listing;
  const offers = pageOffers(listing.photos, listing.reviewOffers ?? []);
  const gone = new Set([...replaced].map((id) => offers.get(id)).filter((o) => o && !o.requested));
  return { ...listing, photos: listing.photos.filter((p) => !replaced.has(p.id)), ...(listing.reviewOffers ? { reviewOffers: listing.reviewOffers.filter((o) => !gone.has(o)) } : {}) };
}

export function useKeptIds(key: string) {
  const [kept, setKept] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(key) ?? "[]") as string[]); } catch { return new Set(); }
  });
  const keep = useCallback((ids: string[]) => setKept((held) => {
    const next = new Set([...held, ...ids]);
    try { localStorage.setItem(key, JSON.stringify([...next].slice(-200))); } catch { }
    return next;
  }), [key]);
  return [kept, keep] as const;
}
