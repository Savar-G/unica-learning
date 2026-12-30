import { useCallback, useState } from "react";
import type { HelpPage, ScanReviewOffer } from "@/lib/scan-manual-review-copy";
import { photoCheckPending, type DayPage, type StackPhoto, type StackTile, type StackUpload } from "@/lib/scan-stack";

export interface PhotoHelp { id: string; page: HelpPage | null }

const PHOTO_FAILED: readonly string[] = ["qr", "page", "flat", "image", "size"];

const unidentified = (id: string) => id.slice(0, -1) + (id.endsWith("0") ? "1" : "0");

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
    return tile.title === "Unknown page" ? { id: unidentified(photo.id), page: null } : { id: photo.id, page: { book: photo.book, pageNumber: photo.pageNumber, childId: child } };
  }
  const upload = uploads.find((u) => u.key === tile.uploadKey);
  if (upload?.status !== "refused" || !PHOTO_FAILED.includes(upload.reason ?? "")) return null;
  const { kept } = upload;
  return kept ? { id: kept.photoId, page: { book: kept.book, pageNumber: kept.pageNumber, childId: kept.child } }
    : { id: upload.reservation ?? upload.key.replace("local:", ""), page: null };
}

export const openOffers = (offers: readonly ScanReviewOffer[], uploads: readonly StackUpload[], retaken: ReadonlySet<string>) =>
  offers.filter((o) => o.requested || !(retaken.has(o.photo_id) || uploads.some((u) => u.kept?.photoId === o.retake_of && u.reservation !== o.photo_id)));

export function offerFor(tile: StackTile, uploads: readonly StackUpload[], offers: readonly ScanReviewOffer[]) {
  const id = tile.photoId ?? uploads.find((u) => u.key === tile.uploadKey)?.reservation;
  return offers.find((o) => o.photo_id === id || (tile.photoId && !o.placed && o.retake_of === id));
}

export function withoutReplaced<L extends { photos: StackPhoto[]; reviewOffers?: ScanReviewOffer[] }>(listing: L, replaced: ReadonlySet<string>): L {
  return { ...listing, photos: listing.photos.filter((p) => !replaced.has(p.id)), reviewOffers: listing.reviewOffers?.filter((o) => o.requested || !replaced.has(o.retake_of ?? "")) };
}

export function useKeptIds(key: string) {
  const [kept, setKept] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(key) ?? "[]") as string[]); } catch { return new Set(); }
  });
  const keep = useCallback((ids: string[]) => setKept((held) => {
    if (ids.every((id) => held.has(id))) return held;
    const next = new Set([...held, ...ids]);
    try { localStorage.setItem(key, JSON.stringify([...next].slice(-200))); } catch { }
    return next;
  }), [key]);
  return [kept, keep] as const;
}
