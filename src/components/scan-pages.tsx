"use client";

import { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { browserClient } from "@/lib/supabase-browser";
import { PHOTO_ENCODING, prepareScanPhoto, scanThumbnail, SMALLER_ENCODING } from "@/lib/scan-photo-browser";
import { addingCount, buildStack, replacementVerdict, photoCheckPending, scanPollDelay, scanWorkPending, duplicateNote, refusalCopy, roomNote, sendLabel, spreadNote, type DayPage, type KeptPhoto, type StackPhoto, type StackTile, type StackUpload, type UploadRefusal } from "@/lib/scan-stack";
import { dayStrip, markState, pageScore, scoreLine, todaysPages, type StripState, type StripTile } from "@/lib/scan-day-strip";
import { closeLine, fixLine, waitLine, type FixKind } from "@/lib/scan-next-step";
import { readRetakeCause, retakeEventStatus } from "@/lib/scan-retake-cause";
import { retakeGuidance } from "@/lib/scan-refusal-copy";
import { PHOTO_PROBLEM_TEXT, type PhotoCheckView, type PhotoProblem } from "@/lib/scan-photo-check-text";
import { SCANNING_COOKIE, SCANNING_SECONDS } from "@/lib/scan-tab";
import { localDay, PACIFIC_ZONE, type FamilyZone } from "@/lib/family-time";
import { recordActivity } from "@/lib/customer-activity-client";
import { scanEventTicket } from "@/lib/scan-track";
import { nextUploads, REQUEST_TIMEOUT_MS, roomWait, ScanRetryPhotos, UPLOAD_TIMEOUT_MS, waitsForRoom } from "@/lib/scan-upload-queue";
import { offerFor, openOffers, photoHelp, placeUploads, savedPhotoOf, useKeptIds, withoutReplaced } from "@/lib/scan-help";
import { workbooksPath } from "@/lib/parent-shell";
import { ScanGaps } from "@/components/scan-gaps";
import { ScanManualReview, ScanTeamHelp } from "@/components/scan-manual-review";
import { ScanRetakeCard } from "@/components/scan-retake-card";
import { Sheet } from "@/components/scan-sheet";
import { ScanPreview } from "@/components/scan-preview";
import "./scan-pages.css";
import "./parent-scan.css";

type Mode = "phone" | "desktop";
type Filed = { child_id?: string; child?: string; page?: number; page_id?: string; retake_of?: string | null };
type SiblingPhoto = { id: string; page: number | null; pageId?: string; childId: string; child: string; check: "checking" | "ready" | "review" | "stopped" | "sent" };
type PreviewAnswer = { preview?: { status?: string; reason?: string; original?: boolean }; photoCheck?: PhotoCheckView };
type Local = StackUpload & { file: File; source?: "camera" | "library"; replaceOf?: string; smaller?: boolean };

export type ScanListing = { marking?: boolean; checks: boolean; photos: StackPhoto[]; pages: DayPage[]; scanned?: string[] | null; reviewOffers?: import("@/lib/scan-manual-review-copy").ScanReviewOffer[] };

const UPLOAD_REFUSALS: readonly string[] = ["qr", "page", "duplicate", "flat", "image", "size", "frequency", "daily", "quota"];
const uploadRefusal = (code: string): UploadRefusal => (UPLOAD_REFUSALS.includes(code) ? code as UploadRefusal : "unavailable");
const ENDED: readonly string[] = ["expired", "rejected", "deleted", "refused"];
const SENDING_PROBLEMS: readonly string[] = ["unavailable", "size", "image", "frequency", "daily", "quota"];
const NOT_THE_PHOTO: readonly string[] = ["unavailable", "frequency", "quota"];
export const DUPLICATE_NOTE_MS = 20_000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const CHECK_ASK_MS = 6000, BUSY_ASK_MS = 1500, QUICK_BUSY_ASKS = 8;
const CHECKING_POLL_MS = 2000;
const BLUR_WAIT_MS = 70_000;

class ApiError extends Error {
  constructor(code: string, readonly data: Record<string, unknown> = {}) { super(code); }
}
async function api(path: string, init?: RequestInit, timeout = REQUEST_TIMEOUT_MS) {
  let response: Response;
  const signal = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(timeout) : undefined;
  try { response = await fetch(path, { ...init, cache: "no-store", signal }); } catch { throw new ApiError(signal?.aborted ? "timeout" : "unavailable"); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(data.error ?? "unavailable", data && typeof data === "object" ? data : {});
  return data;
}
const holdSeconds = (ms: number) => Math.min(600, Math.max(1, Math.ceil(ms / 1000)));
const CAPTURE_HOLD_SECONDS = 600;
export const CAPTURE_RENEW_MS = 270_000;
// External (Supabase begin_scan_calibration): answers "busy" when a family already has 2 active uploads, checks and marking jobs.
const CHECKS_AT_ONCE = 2;
const codeOf = (error: unknown) => (error instanceof Error ? error.message : "unavailable");
function noteScanning() {
  try { document.cookie = `${SCANNING_COOKIE}=1; Max-Age=${SCANNING_SECONDS}; Path=/; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`; } catch {}
}

const ICONS = {
  fold: <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M14 10h22v30H14z" fill="#fff" /><path d="M14 10l-6 3v30l6-3" fill="#ddd" /><path d="M19 17h12M19 22h12M19 27h8" strokeWidth="1.4" /></svg>,
  light: <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="24" cy="24" r="8" fill="#ffc93c" /><path d="M24 6v6M24 36v6M6 24h6M36 24h6M11 11l4 4M33 33l4 4M37 11l-4 4M15 33l-4 4" /></svg>,
  corners: <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M12 15V9h6M30 9h6v6M12 33v6h6M30 39h6v-6" /><rect x="17" y="15" width="14" height="18" fill="#fff" strokeWidth="1.2" /></svg>,
  camera: <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.8l1.4-2h4.6l1.4 2h1.8A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5z" /><circle cx="12" cy="12.5" r="3.5" /></svg>,
  photos: <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="7.5" width="13" height="13" rx="2.5" /><path d="M7.5 4.5H17a3 3 0 0 1 3 3V17M3.5 17l4-4 5.5 5.5" /></svg>,
  check: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 13l4.5 4.5L19 7" /></svg>,
  anyOrder: <svg viewBox="0 0 48 48" fill="none" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="24" cy="24" r="14" fill="#e7f6ee" stroke="#16A06A" /><path d="M17.5 24.5l4.5 4.5 9-10" stroke="#16A06A" /></svg>,
  pencil: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 19l1-4.5L15.5 5 19 8.5 9.5 18z" /></svg>,
  clock: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>,
};

const STATUS_WORDS: Record<StackTile["status"], string> = {
  adding: "Loading…", waiting: "Loading…", checking: "Loading…", ready: "Ready", saved: "Saved", refused: "Needs another photo", unavailable: "Cannot be checked", sent: "Sent for marking",
};

const Tile = memo(function Tile({ tile, thumb, onOpen, reason = tile.reason }: { tile: StackTile; thumb?: string; onOpen: (key: string, opener: HTMLButtonElement) => void; reason?: string | null }) {
  const bad = tile.status === "refused";
  return <li className={`scan-tile is-${tile.status}`}>
    <button type="button" className="scan-tile-button" onClick={(event) => onOpen(tile.key, event.currentTarget)} aria-label={`${tile.label}: ${reason ?? STATUS_WORDS[tile.status]}`}>
      <span className="scan-ph">
        {thumb ? <Image unoptimized width={300} height={400} src={thumb} alt="" /> : <span className="scan-ph-empty" />}
        <span className={`scan-flag is-${tile.status}`} aria-hidden="true">
          {tile.status === "ready" ? ICONS.clock : tile.status === "sent" ? "↑" : bad ? "!" : tile.status === "adding" || tile.status === "checking" ? <span className="scan-spin" /> : null}
        </span>
      </span>
      <span className="scan-tile-l">{tile.label}</span>
      {reason ? <span className="scan-tile-s">{reason}</span> : tile.status === "checking" || tile.status === "adding" || tile.status === "waiting" || tile.status === "sent" ? <span className="scan-tile-s">{STATUS_WORDS[tile.status]}</span> : null}
    </button>
  </li>;
});

export const CAPTURE_CLASS = "scan-capturing";
// External (Older mobile browsers / Safari): lack the file-input cancel event and fire window.focus before change when returning from the picker.
export const PICK_RETURN_MS = 1200;
export const CAPTURE_ENTRY = "unicaScanCapture";
const ownEntry = () => { try { return Boolean((history.state as Record<string, unknown> | null)?.[CAPTURE_ENTRY]); } catch { return false; } };
export const allPagesPath = (child: string) => `${workbooksPath(child)}#page-history`;

export const UNDO_MS = 10_000;

const flagStore = (key: string) => ({
  subscribe: (notify: () => void) => { window.addEventListener("storage", notify); return () => window.removeEventListener("storage", notify); },
  read: () => { try { return localStorage.getItem(key) === "seen"; } catch { return false; } },
  write: () => { try { localStorage.setItem(key, "seen"); window.dispatchEvent(new Event("storage")); } catch { } },
});

const STRIP_FACE: Record<StripState, { glyph: ReactNode; word: string }> = {
  marked: { glyph: ICONS.check, word: "Marked" }, marking: { glyph: "⋯", word: "Marking" }, team: { glyph: ICONS.clock, word: "Team check" }, unfinished: { glyph: ICONS.pencil, word: "Unfinished" }, sent: { glyph: "↑", word: "Sent" },
  ready: { glyph: ICONS.clock, word: "Ready" }, checking: { glyph: <span className="scan-spin" />, word: "Checking" }, saved: { glyph: ICONS.check, word: "Saved" }, scanned: { glyph: ICONS.check, word: "Scanned" },
  retake: { glyph: "!", word: "Retake" }, todo: { glyph: null, word: "To scan" },
};

const SENT_TITLES = { marked: "This page is marked.", marking: "Sent for marking.", team: "Our team is checking some answers.", unfinished: "This page looks unfinished." } as const;

function sentWords(sent: number, started: number, missed: number) {
  const pages = sent === 1 ? "1 page" : `${sent} pages`;
  if (missed) return `${pages} sent for marking. ${missed === 1 ? "1 page was" : `${missed} pages were`} not sent. Try again.`;
  if (started <= 0) return `${pages} sent for marking. Marking is not ready yet. The pages wait here.`;
  return `${pages} sent for marking. Marks show here when they are ready.`;
}

export function ScanPages({ childrenList, parent, noticeAcknowledged, mode = "phone", focus = null, initial, undoMs = UNDO_MS, duplicateMs = DUPLICATE_NOTE_MS, captureRenewMs = CAPTURE_RENEW_MS, now = Date.now, timeZone = PACIFIC_ZONE, allPages = [], emailsMarks = false }: {
  childrenList: { id: string; first_name: string }[];
  initial?: { listing: ScanListing | null; loadFailed?: boolean };
  parent: string;
  noticeAcknowledged: boolean;
  mode?: Mode;
  focus?: { childId: string; label: string } | null;
  undoMs?: number;
  duplicateMs?: number;
  captureRenewMs?: number;
  now?: () => number;
  timeZone?: FamilyZone;
  allPages?: readonly string[];
  emailsMarks?: boolean;
}) {
  const [child, setChild] = useState(focus?.childId ?? childrenList[0]?.id ?? "");
  useEffect(() => { if (child) recordActivity("scanner_opened", "scanner", child); }, [child]);
  const [listing, setListing] = useState<ScanListing | null>(initial?.listing ?? null);
  const [uploads, setUploads] = useState<Local[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [unavailable, setUnavailable] = useState<Set<string>>(() => new Set());
  const [unkept, setUnkept] = useState<number[]>([]);
  const [sheet, setSheet] = useState<{ kind: "add" } | { kind: "notice"; then: "camera" | "library" | null } | { kind: "tile"; key: string; opener: HTMLButtonElement } | null>(null);
  const [acknowledged, setAcknowledged] = useState(noticeAcknowledged);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const [sending, setSending] = useState(false);
  const [checkProblem, setCheckProblem] = useState<{ photo: string; problem: string } | null>(null);
  const onCheckProblem = useCallback((photo: string, problem: string | null) => {
    setCheckProblem((held) => (problem ? (held?.photo === photo && held.problem === problem ? held : { photo, problem }) : held?.photo === photo ? null : held));
  }, []);
  const [failedChecks, setFailedChecks] = useState<Set<string>>(() => new Set());
  const [loadFailed, setLoadFailed] = useState(initial?.loadFailed ?? false);
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const epoch = useRef(0);
  const listFlight = useRef<{ version: number; again: boolean; stale: boolean; promise: Promise<ScanListing | null> } | null>(null);
  const sessionCurrent = useRef(true);
  const uploadsRef = useRef<Local[]>([]);
  const retryPhotos = useRef(new ScanRetryPhotos());
  const running = useRef(new Set<string>());
  const naps = useRef(new Set<() => void>());
  const pumpRef = useRef<() => void>(() => {});
  const checking = useRef({ workers: 0, ids: new Set<string>() });
  const asked = useRef(new Map<string, number>());
  const busyAsked = useRef(new Map<string, number>());
  const savedAsked = useRef(new Set<string>());
  const fetching = useRef(new Set<string>());
  const urls = useRef(new Map<string, string>());
  const hiddenThumbs = useRef(new Set<string>());
  const replacing = useRef<string | null>(null);
  const name = childrenList.find((c) => c.id === child)?.first_name ?? "your child";
  const tipsFlag = useMemo(() => flagStore(`unica.scan-tips.v1:${parent}`), [parent]);
  const tipsSeen = useSyncExternalStore(tipsFlag.subscribe, tipsFlag.read, () => true);
  const [tipsDone, setTipsDone] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [shots, setShots] = useState<string[]>([]);
  const [announce, setAnnounce] = useState("");
  const [landed, setLanded] = useState<Record<string, string>>({});
  const capturingRef = useRef(false);
  const shotsRef = useRef<string[]>([]);
  const pickWatch = useRef<(() => void) | null>(null);
  const pickFromCapture = useRef(false);
  const entry = useRef(false);
  const opener = useRef("dock");
  const closeButton = useRef<HTMLButtonElement>(null);
  const [elsewhere, setElsewhere] = useState<SiblingPhoto[]>([]);
  const siblingChecked = useCallback((id: string, check: SiblingPhoto["check"]) => {
    setElsewhere((pages) => pages.map((p) => p.id === id ? { ...p, check } : p));
  }, []);
  const markSent = (ids: ReadonlySet<string>) => {
    setElsewhere((pages) => pages.map((p) => ids.has(p.id) ? { ...p, check: "sent" } : p));
    dropUploads((u) => u.status === "refused" && ids.has(savedPhotoOf(u)?.photoId ?? ""));
  };
  const fileElsewhere = (id: string, filed: Filed | undefined) => {
    if (!filed?.child_id || filed.child_id === child) return false;
    const page: SiblingPhoto = { id, page: filed.page ?? null, pageId: filed.page_id, childId: filed.child_id, child: filed.child ?? "another child", check: "checking" };
    setElsewhere((pages) => [...pages.filter((p) => p.id !== id && (!p.pageId || p.pageId !== page.pageId)), page]);
    return true;
  };
  const [leftOpen, setLeftOpen] = useState<{ id: string; name: string }[]>([]);
  const filedOf = useRef(new Map<string, Filed>()), replaced = useRef(new Set<string>());
  const recordFiled = (id: string, filed: Filed) => {
    filedOf.current.set(id, filed);
    const old = filed.retake_of;
    if (!old) return;
    replaced.current.add(old);
    setListing((l) => l && withoutReplaced(l, replaced.current));
    dropUploads((u) => u.uploadedId === old || (u.status === "refused" && savedPhotoOf(u)?.photoId === old));
  };
  const [batch, setBatch] = useState<string[]>([]);
  const held = useRef(new Set<string>());
  const heldAt = useRef(new Map<string, number>());
  const dueAsked = useRef(false);
  const [fullImage, setFullImage] = useState<{ id: string; url: string } | null>(null);
  const [undone, keepUndone] = useKeptIds(`unica.scan-undone.v1:${parent}`);
  const [helped, keepHelped] = useKeptIds(`unica.scan-helped.v1:${parent}`);
  const [retaken, keepRetaken] = useKeptIds(`unica.scan-retaken.v1:${parent}`);
  const waits = useRef(new Map<string, number>());
  const [problems, setProblems] = useState<Record<string, PhotoProblem>>({});
  const [tried, setTried] = useState<Set<string>>(() => new Set());
  const [retakeAt, setRetakeAt] = useState(0);
  const [online, setOnline] = useState(true);
  const blurSince = useRef(new Map<string, number>());
  const progress = useRef({ signature: "", at: Date.now(), readAt: Date.now() });

  const putUploads = useCallback((next: Local[]) => {
    retryPhotos.current.prune(next);
    progress.current.at = Date.now();
    uploadsRef.current = next;
    setUploads(next);
  }, []);
  const patchUpload = useCallback((key: string, patch: Partial<Local>) => putUploads(uploadsRef.current.map((u) => (u.key === key ? { ...u, ...patch } : u))), [putUploads]);
  const keepUrl = useCallback((key: string, url: string, hidden = false) => {
    const old = urls.current.get(key);
    if (old && old !== url) URL.revokeObjectURL(old);
    urls.current.set(key, url);
    if (hidden) { hiddenThumbs.current.add(key); return; }
    hiddenThumbs.current.delete(key);
    setThumbs((t) => ({ ...t, [key]: url }));
  }, []);
  const dropUrl = useCallback((key: string) => {
    hiddenThumbs.current.delete(key);
    const url = urls.current.get(key);
    if (url) { URL.revokeObjectURL(url); urls.current.delete(key); }
  }, []);
  const wakeAll = useCallback(() => { for (const wake of [...naps.current]) wake(); }, []);
  const nap = (ms: number) => new Promise<void>((resolve) => {
    const done = () => { clearTimeout(timer); naps.current.delete(done); resolve(); };
    const timer = setTimeout(done, ms);
    naps.current.add(done);
  });
  const clearAll = useCallback(() => {
    epoch.current++;
    blurSince.current.clear(); progress.current = { signature: "", at: Date.now(), readAt: Date.now() };
    listFlight.current = null; setFailedChecks(new Set());
    for (const url of urls.current.values()) URL.revokeObjectURL(url);
    urls.current.clear(); hiddenThumbs.current.clear(); fetching.current.clear(); asked.current.clear(); savedAsked.current.clear();
    running.current.clear(); wakeAll(); checking.current = { workers: 0, ids: new Set() }; replacing.current = null;
    setThumbs({}); setUnavailable(new Set()); putUploads([]); setListing(null); setSheet(null); setSending(false); setMessage(null); setLoadFailed(false);
    held.current.clear(); heldAt.current.clear(); dueAsked.current = false; filedOf.current.clear(); setBatch([]); setProblems({}); setTried(new Set()); setShots([]); setAnnounce(""); setLanded({}); setElsewhere([]); setLeftOpen([]); setCapturing(false); setRetakeAt(0);
  }, [putUploads, wakeAll]);

  const load = useCallback((): Promise<ScanListing | null> => {
    const version = epoch.current;
    if (!sessionCurrent.current) return Promise.resolve(null);
    if (listFlight.current?.version === version) {
      listFlight.current.again = true;
      return listFlight.current.promise;
    }
    const flight = { version, again: false, stale: false, promise: Promise.resolve<ScanListing | null>(null) };
    listFlight.current = flight;
    flight.promise = (async () => {
      let data: ScanListing;
      try {
        do {
          flight.again = flight.stale = false;
          const due = !dueAsked.current;
          dueAsked.current = true;
          data = withoutReplaced(await api(`/api/account/scans?child=${child}${due ? "&due=1" : ""}`), replaced.current);
          if (version !== epoch.current || !sessionCurrent.current) return null;
          if (flight.stale) continue;
          const checkedPhotos = data.photos.map((p) => unavailable.has(p.id) && p.check === "checking" ? { ...p, check: "unavailable" as const } : p);
          const resolved = uploadsRef.current.filter((u) => replacementVerdict(u, checkedPhotos, data.checks));
          for (const u of resolved) {
            const photo = replacementVerdict(u, checkedPhotos, data.checks)!;
            const previous = u.target?.photoId ?? u.replaceOf;
            if (previous && !data.photos.some((p) => p.id === previous)) dropUrl(previous);
            if (u.target && (photo.pageId !== u.target.pageId || photo.workbookId !== u.target.workbookId)) {
              const day = data.pages.find((p) => p.id === photo.pageId)?.day;
              setMessage({ text: `This photo is page ${photo.pageNumber}${day ? `, ${day}` : ""}. It did not replace page ${u.target.pageNumber}${u.target.day ? `, ${u.target.day}` : ""}. Take another photo of page ${u.target.pageNumber}.`, failed: false });
            }
          }
          const signature = JSON.stringify(data);
          if (signature !== progress.current.signature) progress.current = { signature, at: Date.now(), readAt: Date.now() };
          else progress.current.readAt = Date.now();
          setListing(data); setLoadFailed(false);
          const stillChecking = new Set(data.photos.filter((p) => p.check === "checking" || photoCheckPending(p)).map((p) => p.id));
          const timedOut = new Set<string>();
          for (const p of data.photos) {
            if (!photoCheckPending(p)) { blurSince.current.delete(p.id); continue; }
            const since = blurSince.current.get(p.id) ?? Date.now();
            blurSince.current.set(p.id, since);
            if (Date.now() - since >= BLUR_WAIT_MS) timedOut.add(p.id);
          }
          setFailedChecks((s) => new Set([...s].filter((id) => stillChecking.has(id)).concat([...timedOut])));
          if (resolved.length) putUploads(uploadsRef.current.filter((u) => !resolved.includes(u)));
          const found: Record<string, PhotoProblem> = {};
          for (const p of data.photos) if (p.photoCheck?.state === "done" && p.photoCheck.problem) found[p.id] = p.photoCheck.problem;
          if (Object.keys(found).length) setProblems((p) => ({ ...p, ...found }));
        } while (flight.again);
        return data;
      } catch (error) {
        if (version === epoch.current && sessionCurrent.current) setLoadFailed(true);
        throw error;
      } finally { if (listFlight.current === flight) listFlight.current = null; }
    })();
    return flight.promise;
  }, [child, dropUrl, putUploads, unavailable]);

  useEffect(() => {
    const { data } = browserClient().auth.onAuthStateChange((_event, session) => {
      if (session?.user.id !== parent) { sessionCurrent.current = false; clearAll(); setMessage({ text: "Your account changed. Sign in again to view photos.", failed: true }); }
    });
    const hide = () => clearAll();
    window.addEventListener("pagehide", hide);
    return () => { data.subscription.unsubscribe(); window.removeEventListener("pagehide", hide); clearAll(); };
  }, [parent, clearAll]);

  useEffect(() => {
    if (!child) return;
    void load().catch(() => setLoadFailed(true));
  }, [child, load]);

  useEffect(() => { if (mode === "phone") noteScanning(); }, [mode]);
  useEffect(() => { const current = epoch.current; scanEventTicket(() => sessionCurrent.current && epoch.current === current)("scan_entry", "opened"); }, []);

  useEffect(() => {
    if (mode !== "phone" || !listing) return;
    const version = epoch.current;
    const pending = listing.photos.filter((p) => p.state === "pending" && !savedAsked.current.has(p.id));
    if (!pending.length) return;
    for (const p of pending) savedAsked.current.add(p.id);
    void (async () => {
      let saved = false;
      for (const p of pending) {
        if (version !== epoch.current || !sessionCurrent.current) return;
        try { await api(`/api/account/scans/${p.id}`, { method: "POST" }); saved = true; } catch { if (version === epoch.current) savedAsked.current.delete(p.id); }
      }
      if (saved && version === epoch.current) await load().catch(() => {});
    })();
  }, [listing, load, mode]);

  const dropSettled = useEffectEvent(({ photos, reviewOffers }: ScanListing) => {
    const here = new Set([...photos.map((p) => p.id), ...(reviewOffers ?? []).filter((o) => o.requested).map((o) => o.photo_id)]);
    dropUploads((u) => u.status === "refused" && here.has(u.reservation ?? "") && !running.current.has(u.key), true);
    dropUploads((u) => u.status === "refused" && photos.some((p) => p.pageId === savedPhotoOf(u)?.pageId && p.id !== savedPhotoOf(u)?.photoId));
  });
  useEffect(() => { if (listing) dropSettled(listing); }, [listing]);

  const keepThumbnail = useEffectEvent((id: string, blob: Blob) => {
    const hidden = !capturing && !checkingNow && id !== openPhoto && sentIds.has(id);
    const defer = hidden && localDay(renderedAt, timeZone) === localDay(now(), timeZone);
    keepUrl(id, URL.createObjectURL(blob), defer);
  });
  useEffect(() => {
    if (!listing) return;
    const version = epoch.current;
    const wanted = listing.photos.filter((p) => !urls.current.has(p.id) && !fetching.current.has(p.id));
    if (!wanted.length) return;
    for (const p of wanted) fetching.current.add(p.id);
    const one = async (p: StackPhoto) => {
      try {
        const response = await fetch(`/api/account/scans/${p.id}/image?size=thumb`, { cache: "no-store" });
        if (!response.ok) return;
        const blob = await response.blob();
        // External (Mobile browsers): decoding 30 full-resolution camera photos simultaneously exceeds mobile RAM limits, so downscale to thumbnails.
        const small = response.headers.get("X-Scan-Size") === "thumb" ? blob : await scanThumbnail(blob);
        if (version === epoch.current) keepThumbnail(p.id, small ?? blob);
      } catch {} finally { fetching.current.delete(p.id); }
    };
    void (async () => { for (let i = 0; i < wanted.length; i += 2) { if (version !== epoch.current) return; await Promise.all(wanted.slice(i, i + 2).map(one)); } })();
  }, [listing]);

  const checkPhotos = useCallback(async (pool: { workers: number; ids: Set<string> }) => {
    if (!listing) return;
    const version = epoch.current;
    let mine: string | null = null;
    const letGo = () => { if (mine) pool.ids.delete(mine); mine = null; };
    pool.workers++;
    try {
      for (;;) {
        letGo();
        const now = Date.now();
        const due = (p: { id: string }) => !pool.ids.has(p.id) && now - (asked.current.get(p.id) ?? 0) > CHECK_ASK_MS;
        const next = listing.photos.filter((p) => p.state === "saved" && due(p) && (p.check === "checking" || (photoCheckPending(p) && !p.photoCheck)) && !failedChecks.has(p.id) && !unavailable.has(p.id))
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(0) ?? elsewhere.find((p) => p.check === "checking" && due(p));
        if (!next || version !== epoch.current) return;
        asked.current.set(next.id, now);
        mine = next.id; pool.ids.add(next.id);
        const answer: PreviewAnswer | null = await api(`/api/account/scans/${next.id}/preview`, { method: "POST", headers: { "Content-Type": "application/json" } }).catch(() => null);
        if (version !== epoch.current) return;
        if ("child" in next && answer?.preview?.status !== "busy") {
          const preview = answer?.preview;
          siblingChecked(next.id, preview?.status !== "ready" ? "stopped" : preview.original ? "review" : "ready");
          return;
        }
        if (!answer?.preview?.status) { setFailedChecks((s) => new Set(s).add(next.id)); return; }
        const status = answer?.preview?.status;
        if (status === "refused" && answer.preview.reason === "check-timeout") { setFailedChecks((s) => new Set(s).add(next.id)); return; }
        if (status === "unavailable") setUnavailable((s) => new Set(s).add(next.id));
        if (status === "ready" || status === "refused") { await load().catch(() => {}); return; }
        if (status === "busy") {
          const n = (busyAsked.current.get(next.id) ?? 0) + 1;
          busyAsked.current.set(next.id, n);
          if (n <= QUICK_BUSY_ASKS && document.visibilityState === "visible") { await wait(BUSY_ASK_MS); asked.current.set(next.id, 0); continue; }
          return;
        }
        if (status !== "unavailable") return;
      }
    } finally { letGo(); pool.workers--; }
  }, [listing, elsewhere, siblingChecked, unavailable, failedChecks, load]);
  const runChecks = useCallback(() => {
    if (!listing?.checks || !navigator.onLine || document.visibilityState !== "visible") return;
    for (let free = CHECKS_AT_ONCE - checking.current.workers; free > 0; free--) void checkPhotos(checking.current);
  }, [listing, checkPhotos]);
  useEffect(() => { runChecks(); }, [runChecks]);

  const photos = useMemo(() => (listing?.photos ?? []).map((p) => (failedChecks.has(p.id) ? { ...p, checkFailed: true } : unavailable.has(p.id) && p.check === "checking" ? { ...p, check: "unavailable" as const } : p)), [listing, unavailable, failedChecks]);

  const siblingChecking = Boolean(listing?.checks) && elsewhere.some((p) => p.check === "checking");
  const checkingNow = scanWorkPending({ photos, uploads, checks: Boolean(listing?.checks), marking: Boolean(listing?.marking) }) || siblingChecking;
  const automaticNow = scanWorkPending({ photos: photos.filter((p) => !p.sentAt || (p.marks?.automaticPending ?? 1) > 0), uploads, checks: Boolean(listing?.checks), marking: Boolean(listing?.marking) }) || siblingChecking;
  const live = mode === "desktop" || checkingNow;
  useEffect(() => {
    if (!child) return;
    const refresh = () => {
      if (!navigator.onLine || document.visibilityState !== "visible" || listFlight.current) return;
      const now = Date.now();
      const delay = scanPollDelay(now - progress.current.at, automaticNow);
      if (now - progress.current.readAt < delay) return;
      progress.current.readAt = now;
      void load().catch(() => {});
    };
    const timer = live ? setInterval(refresh, CHECKING_POLL_MS) : undefined;
    const seen = () => { if (navigator.onLine && document.visibilityState === "visible") { progress.current.at = Date.now(); void load().catch(() => {}); } };
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("online", seen);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", seen); window.removeEventListener("online", seen); };
  }, [live, child, load, automaticNow]);

  async function uploadOne(u: Local, version: number): Promise<{ id: string; thumb: Blob } | UploadRefusal> {
    if (version !== epoch.current || !sessionCurrent.current) return "unavailable";
    const { blob: prepared, until } = retryPhotos.current.take(u) ?? {};
    let blob: Blob;
    try { blob = await (prepared ?? prepareScanPhoto(u.file, u.smaller ? SMALLER_ENCODING : PHOTO_ENCODING)); }
    catch (error) { const code = codeOf(error); return code === "size" ? "size" : code === "unavailable" ? "unavailable" : "image"; }
    if (version !== epoch.current || !sessionCurrent.current) return "unavailable";
    const body = { blob, smaller: Boolean(u.smaller), file: u.file };
    let id = u.reservation ?? crypto.randomUUID();
    for (let fresh = false; ; fresh = true) {
      patchUpload(u.key, { reservation: id });
      const result = await sendPhoto(u.key, id, body, version, u.replaceOf);
      if (result === "sent") break;
      if (result === "ended" && !fresh) { id = crypto.randomUUID(); continue; }
      const refusal = result === "ended" ? "unavailable" : result;
      const current = uploadsRef.current.find((x) => x.key === u.key);
      const retryable = NOT_THE_PHOTO.includes(refusal) || (refusal === "duplicate" && current?.replaceable);
      if (retryable && version === epoch.current && sessionCurrent.current && current?.file === body.file && Boolean(current.smaller) === body.smaller) {
        retryPhotos.current.keep(current, body.blob, until);
      }
      return refusal;
    }
    if (version !== epoch.current || !sessionCurrent.current) return "unavailable";
    savedAsked.current.add(id);
    await api(`/api/account/scans/${id}`, { method: "POST" }).catch(() => { if (version === epoch.current) savedAsked.current.delete(id); });
    return { id, thumb: body.blob };
  }

  async function waitForRoom(key: string, code: string, tries: number, version: number) {
    const step = roomWait(code, tries);
    const here = () => version === epoch.current && sessionCurrent.current && uploadsRef.current.some((x) => x.key === key);
    if (!here()) return false;
    if (step.held && !uploadsRef.current.find((x) => x.key === key)?.held) patchUpload(key, { held: true });
    await nap(step.delayMs);
    return here();
  }

  async function sendPhoto(key: string, id: string, body: { blob: Blob; smaller: boolean; file: File }, version: number, replaceOf?: string): Promise<"sent" | "ended" | UploadRefusal> {
    let admission: { state: string } | null = null;
    let busy = 0;
    while (!admission) {
      if (version !== epoch.current) return "unavailable";
      try { admission = await api("/api/account/scans", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, child, bytes: body.blob.size }) }); }
      catch (error) {
        const code = codeOf(error);
        if (waitsForRoom(code)) { if (await waitForRoom(key, code, busy++, version)) continue; return "unavailable"; }
        return ENDED.includes(code) ? "ended" : uploadRefusal(code);
      }
    }
    if (uploadsRef.current.find((x) => x.key === key)?.held) patchUpload(key, { held: false });
    for (let attempt = 0; ; attempt++) {
      if (version !== epoch.current) return "unavailable";
      try {
        const data = admission.state === "reserved"
          ? await api(`/api/account/scans/${id}${replaceOf ? `?replace=${replaceOf}` : ""}`, { method: "PUT", body: body.blob }, UPLOAD_TIMEOUT_MS)
          : await api(`/api/account/scans/${id}`);
        const state = data.photo?.state;
        const second = data.spread as { id: string; state?: string; page?: number } | undefined;
        if (second?.page && version === epoch.current && !["saved", "duplicate"].includes(second.state ?? "")) setUnkept((pages) => pages.includes(second.page!) ? pages : [...pages, second.page!].sort((a, b) => a - b));
        if (state === "pending" || state === "saved") {
          recordFiled(id, data.photo);
          if (second && ["pending", "saved"].includes(second.state ?? "")) {
            const filed: Filed = await api(`/api/account/scans/${second.id}`).then((d) => d.photo).catch(() => null) ?? { ...data.photo, page: undefined, page_id: undefined, retake_of: undefined };
            if (version === epoch.current) { recordFiled(second.id, filed); fileElsewhere(second.id, filed); }
          }
          return "sent";
        }
        throw new Error(state === "reserved" ? "reserved" : ENDED.includes(state) ? state : "uncertain");
      } catch (error) {
        const code = codeOf(error);
        if (waitsForRoom(code)) { if (await waitForRoom(key, code, busy++, version)) { attempt--; continue; } return "unavailable"; }
        if (code === "timeout" && !body.smaller) {
          try { body.blob = await prepareScanPhoto(body.file, SMALLER_ENCODING); body.smaller = true; patchUpload(key, { smaller: true }); } catch { }
        }
        if (code === "reserved" && attempt < 5) { admission = { state: "reserved" }; await wait(1000); continue; }
        if ((code === "uncertain" || code === "unavailable" || code === "timeout") && attempt < 5) { admission = { state: "check" }; await wait(2000); continue; }
        if (code === "duplicate" && error instanceof ApiError) {
          const page = error.data.page, replaceable = error.data.replaceable;
          patchUpload(key, { page: typeof page === "number" ? page : undefined, replaceable: typeof replaceable === "string" ? replaceable : undefined });
        }
        if ((code === "qr" || code === "flat") && error instanceof ApiError) {
          patchUpload(key, { retakeCause: readRetakeCause(error.data.retakeCause) });
          if (error.data.kept) placeRefused(key, error.data.kept as KeptPhoto);
        }
        return ENDED.includes(code) ? "ended" : uploadRefusal(code);
      }
    }
  }

  function release(u: Local | undefined) {
    if (u?.reservation) void api(`/api/account/scans/${u.reservation}/release`, { method: "POST" }).catch(() => {});
  }

  function retireUploads(identity: string, keepKey?: string) {
    const superseded = uploadsRef.current.filter((upload) => upload.key !== keepKey && (upload.key === identity || upload.uploadedId === identity || upload.reservation === identity));
    for (const upload of superseded) release(upload);
    return uploadsRef.current.filter((upload) => !superseded.includes(upload));
  }

  function placeRefused(key: string, kept: KeptPhoto) {
    const target = uploadsRef.current.find((u) => u.key === key)?.target;
    const owner = kept.child === child ? undefined : childrenList.find((c) => c.id === kept.child)?.first_name ?? "another child";
    dropUploads((u) => u.key !== key && (u.kept || u.status === "refused") && savedPhotoOf(u)?.photoId === kept.photoId);
    patchUpload(key, { kept: { ...kept, owner } });
    if (target && target.pageId !== kept.pageId) setMessage({ text: `This photo is page ${kept.pageNumber}${owner ? ` in ${owner}'s pages` : ""}. Take another photo of page ${target.pageNumber}.`, failed: false });
  }

  async function runUpload(next: Local, version: number) {
    try {
      patchUpload(next.key, { status: "uploading" });
      const emit = scanEventTicket(() => sessionCurrent.current && version === epoch.current);
      const result = await uploadOne(next, version);
      if (version !== epoch.current || !sessionCurrent.current) return;
      emit("scan_upload_outcome", typeof result === "string" ? result === "unavailable" ? "failed" : "refused" : "saved");
      const n = shotsRef.current.indexOf(next.key) + 1;
      if (n > 0 && capturingRef.current) setAnnounce(typeof result === "string" && SENDING_PROBLEMS.includes(result) ? `Photo ${n}: ${refusalCopy(result).title}` : `Photo ${n} added`);
      if (typeof result === "string") {
        patchUpload(next.key, { status: "refused", reason: result, held: false });
        const actualPage = uploadsRef.current.find((u) => u.key === next.key)?.page;
        if (result === "duplicate" && next.target && actualPage && actualPage !== next.target.pageNumber) {
          setMessage({ text: `This photo is page ${actualPage}, which is already scanned. Take another photo of page ${next.target.pageNumber}.`, failed: false });
        }
      }
      else {
        const local = urls.current.get(next.key);
        if (local) { urls.current.delete(next.key); keepUrl(result.id, local); }
        else void scanThumbnail(result.thumb).then((small) => { if (version === epoch.current) keepUrl(result.id, URL.createObjectURL(small ?? result.thumb)); });
        setLanded((l) => ({ ...l, [next.key]: result.id }));
        const filed = filedOf.current.get(result.id);
        if (fileElsewhere(result.id, filed)) putUploads(uploadsRef.current.filter((u) => u.key !== next.key));
        else patchUpload(next.key, { status: "uploaded", uploadedId: result.id });
      }
      await load().catch(() => {});
    } finally {
      if (version === epoch.current) { running.current.delete(next.key); pumpRef.current(); }
    }
  }

  const pump = useCallback(() => {
    if (!sessionCurrent.current) return;
    const version = epoch.current;
    for (const key of nextUploads(uploadsRef.current, running.current)) {
      const next = uploadsRef.current.find((u) => u.key === key);
      if (!next) continue;
      running.current.add(key);
      void runUpload(next, version);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [child, load, keepUrl, patchUpload, putUploads]);
  useEffect(() => { pumpRef.current = pump; }, [pump]);

  function add(files: FileList | null, source: "camera" | "library") {
    if (!files?.length || !sessionCurrent.current) return;
    const replaces = replacing.current;
    replacing.current = null;
    let list = uploadsRef.current;
    const oldLocal = placedUploads.find((u) => u.key === replaces);
    const oldPhoto = listing?.photos.find((p) => p.id === replaces);
    const oldPage = listing?.pages.find((p) => p.id === oldPhoto?.pageId);
    const target = oldLocal?.target ?? (oldPhoto ? { photoId: oldPhoto.id, pageId: oldPhoto.pageId, workbookId: oldPhoto.workbookId, pageNumber: oldPhoto.pageNumber, day: oldPage?.day ?? null } : undefined);
    keepRetaken([oldLocal?.reservation, ...(listing?.reviewOffers ?? []).filter((o) => o.retake_of && o.retake_of === (oldLocal?.kept ?? target)?.photoId).map((o) => o.photo_id)].filter((id) => id !== undefined));
    if (replaces) list = retireUploads(replaces);
    const added: Local[] = [...files].map((file, i) => ({
      key: `local:${crypto.randomUUID()}`, file, status: "waiting" as const, source,
      target: i === 0 ? target : undefined,
      replaceOf: i === 0 ? oldLocal?.kept?.photoId ?? target?.photoId : undefined,
    }));
    const version = epoch.current;
    void (async () => {
      for (const u of added) {
        const small = await scanThumbnail(u.file);
        if (version !== epoch.current || !uploadsRef.current.some((x) => x.key === u.key)) continue;
        try { keepUrl(u.key, URL.createObjectURL(small ?? u.file)); } catch {}
      }
    })();
    putUploads([...list, ...added]);
    if (target) setRetakeAt(0);
    if (phone && pickFromCapture.current && !capturingRef.current) { pushEntry(); capturingRef.current = true; setCapturing(true); }
    setShots((s) => [...s.filter((k) => !replaces || (k !== replaces && landed[k] !== replaces)), ...added.map((u) => u.key)]);
    if (!tipsSeen) { tipsFlag.write(); setTipsDone(true); }
    noteScanning();
    setMessage(null); setSheet(null);
    pump();
  }

  // External (iOS Safari): blocks opening file/camera inputs unless triggered synchronously inside a user tap gesture.
  function open(which: "camera" | "library", replaces: string | null = null) {
    if (!acknowledged) { setSheet({ kind: "notice", then: which }); replacing.current = replaces; return; }
    if (!sessionCurrent.current) return;
    if (replaces) {
      const tile = tiles.find((t) => t.key === replaces);
      const current = epoch.current;
      scanEventTicket(() => sessionCurrent.current && epoch.current === current)("scan_retake_reason", retakeEventStatus(tile?.refusal, tile?.retakeCause));
    }
    replacing.current = replaces;
    setSheet(null);
    pick(which);
  }

  function pick(which: "camera" | "library") {
    const input = (which === "camera" ? camera : library).current;
    if (!input) return;
    pickWatch.current?.();
    pickFromCapture.current = capturingRef.current;
    const hasCancel = "oncancel" in input;
    let away = false, timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearTimeout(timer);
      input.removeEventListener("cancel", cancelled); input.removeEventListener("change", stop);
      window.removeEventListener("blur", leave); window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", seen);
      if (pickWatch.current === stop) pickWatch.current = null;
    };
    const cancelled = () => { stop(); if (capturingRef.current && shotsRef.current.length === 0) { capturingRef.current = false; setCapturing(false); } };
    const leave = () => { away = true; };
    const back = () => { if (!away) return; clearTimeout(timer); timer = setTimeout(cancelled, PICK_RETURN_MS); };
    const seen = () => { if (document.visibilityState === "hidden") leave(); else back(); };
    input.addEventListener("cancel", cancelled); input.addEventListener("change", stop);
    if (!hasCancel) { window.addEventListener("blur", leave); window.addEventListener("focus", back); document.addEventListener("visibilitychange", seen); }
    pickWatch.current = stop;
    input.click();
  }

  function acknowledge(then: "camera" | "library" | null) {
    const version = epoch.current;
    void api("/api/account/scans/notice", { method: "POST" }).then(() => { if (version === epoch.current) setAcknowledged(true); }).catch(() => {});
    setAcknowledged(true); setSheet(null);
    if (then) pick(then);
  }

  const checks = Boolean(listing?.checks);
  const marking = Boolean(listing?.marking);
  const placedUploads = useMemo(() => placeUploads(uploads, photos, listing?.pages ?? [], child), [uploads, photos, listing, child]);
  const stack = useMemo(() => buildStack({ photos, uploads: placedUploads, pages: listing?.pages ?? [], checks, offline: !online }), [photos, placedUploads, listing, checks, online]);
  const unkeptNote = spreadNote(unkept.filter((n) => !photos.some((p) => listing?.pages.find((d) => d.id === p.pageId)?.pageNumber === n)));
  const tiles = useMemo(() => [...stack.refused, ...stack.addingTiles, ...stack.days.flatMap((d) => d.tiles), ...stack.sent], [stack]);
  const openTile = sheet?.kind === "tile" ? tiles.find((t) => t.key === sheet.key) ?? null : null;
  const openPhoto = openTile?.photoId ?? null;
  useEffect(() => {
    if (!openPhoto) return;
    let url: string | null = null, gone = false;
    void fetch(`/api/account/scans/${openPhoto}/image`, { cache: "no-store" }).then(async (response) => {
      if (!response.ok || gone) return;
      const blob = await response.blob();
      if (gone) return;
      url = URL.createObjectURL(blob);
      setFullImage({ id: openPhoto, url });
    }).catch(() => {});
    return () => { gone = true; if (url) URL.revokeObjectURL(url); setFullImage(null); };
  }, [openPhoto]);
  const thumbOf = (t: StackTile) => thumbs[t.photoId ?? t.uploadKey ?? ""];
  const phone = mode === "phone";
  const withTeam = useMemo(() => new Set((listing?.reviewOffers ?? []).filter((o) => o.requested).flatMap((o) => o.retake_of && !o.placed ? [o.photo_id, o.retake_of] : [o.photo_id])), [listing]);
  const stripOf = useCallback((back: number) => dayStrip({ photos, pages: listing?.pages ?? [], tiles, marking, back, withTeam, scanned: listing?.scanned && new Set(listing.scanned) }), [photos, listing, tiles, marking, withTeam]);
  const strip = useMemo(() => stripOf(0), [stripOf]);
  const stripAt = `${child}|${strip?.workbookId ?? ""}|${strip?.day ?? ""}`;
  const [dayBack, setDayBack] = useState({ at: stripAt, n: 0 });
  const back = dayBack.at === stripAt ? dayBack.n : 0;
  const shownStrip = useMemo(() => (back ? stripOf(back) : strip), [back, strip, stripOf]);
  const stepDay = (by: number) => setDayBack({ at: stripAt, n: Math.max(0, back + by) });
  const stripHeading = useRef<HTMLHeadingElement>(null);
  const openGap = (gap: { back: number }) => {
    setDayBack({ at: stripAt, n: gap.back });
    stripHeading.current?.focus({ preventScroll: true });
    stripHeading.current?.closest("section")?.scrollIntoView();
  };
  const renderedAt = now();
  const today = todaysPages(photos, renderedAt, timeZone);
  const sentIds = useMemo(() => new Set(stack.sent.map((t) => t.key)), [stack.sent]);
  const revealThumbs = useCallback((ids: string[]) => {
    const shown: Record<string, string> = {};
    for (const id of ids) {
      if (!hiddenThumbs.current.delete(id)) continue;
      const url = urls.current.get(id);
      if (url) shown[id] = url;
    }
    if (Object.keys(shown).length) setThumbs((t) => ({ ...t, ...shown }));
  }, []);
  useLayoutEffect(() => {
    if (!hiddenThumbs.current.size) return;
    revealThumbs([...hiddenThumbs.current].filter((id) => openPhoto === id || !sentIds.has(id)));
    if (capturing) revealThumbs(shots.map((key) => landed[key]));
  }, [capturing, shots, landed, openPhoto, sentIds, revealThumbs]);
  const openTileSheet = useCallback((key: string, opener: HTMLButtonElement) => {
    revealThumbs([key]);
    setSheet({ kind: "tile", key, opener });
  }, [revealThumbs]);

  async function send(ids: string[] = stack.readyIds) {
    if (!ids.length || sending || !sessionCurrent.current) return;
    const version = epoch.current;
    setSending(true); setMessage(null);
    try {
      const data = await api("/api/account/scans/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ child, ids }) });
      if (version !== epoch.current) return;
      const sent = new Set((data.sent as string[]).filter((id) => ids.includes(id)));
      if (!sent.size) throw new Error("unsent");
      const missed = ids.length - sent.size, sentAt = new Date(now()).toISOString();
      setMessage({ text: sentWords(sent.size, typeof data.marking === "number" ? data.marking : 0, missed), failed: missed > 0 });
      setListing((l) => l && { ...l, photos: l.photos.map((p) => sent.has(p.id) ? { ...p, sentAt: p.sentAt ?? sentAt } : p) });
      markSent(sent);
      wakeAll();
      await load().catch(() => {});
    } catch { if (version === epoch.current) setMessage({ text: "We could not send the pages. Try again.", failed: true }); }
    finally { if (version === epoch.current) setSending(false); }
  }

  const auto = phone && checks;
  const manualOnly = useMemo(() => new Set(photos.filter((p) => p.manualSend).map((p) => p.id)), [photos]);
  const holdOnServer = useCallback((ids: string[], seconds: number) => {
    if (!ids.length) return;
    void api("/api/account/scans/hold", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, seconds }) }).catch(() => {});
  }, []);
  const releaseHolds = useCallback((ids: string[]) => {
    if (!ids.length) return;
    void api("/api/account/scans/hold", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, release: true }) }).catch(() => {});
  }, []);
  const unholdOnServer = useCallback(async (ids: string[]): Promise<string[] | null> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const data = await api("/api/account/scans/hold", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, undo: true }) });
        return Array.isArray(data.released) ? data.released as string[] : [];
      } catch { if (attempt < 2) await wait(1000 * (attempt + 1)); }
    }
    return null;
  }, []);
  const undoneSynced = useRef(new Set<string>());
  useEffect(() => {
    if (!listing) return;
    const ids = listing.photos.filter((p) => !p.sentAt && undone.has(p.id) && !undoneSynced.current.has(p.id)).map((p) => p.id);
    if (!ids.length) return;
    for (const id of ids) undoneSynced.current.add(id);
    void unholdOnServer(ids);
  }, [listing, undone, unholdOnServer]);
  useEffect(() => {
    if (!auto || capturing) return;
    const siblingPages = elsewhere.filter((p) => p.check === "ready").map((p) => p.id);
    const fresh = [...stack.readyIds, ...siblingPages].filter((id) => !held.current.has(id) && !manualOnly.has(id) && !undone.has(id) && !problems[id]);
    if (!fresh.length) return;
    const at = Date.now();
    for (const id of fresh) { held.current.add(id); heldAt.current.set(id, at); }
    setBatch((b) => [...b, ...fresh.filter((id) => !b.includes(id))]);
    holdOnServer(fresh, holdSeconds(undoMs));
  }, [auto, capturing, stack.readyIds, elsewhere, manualOnly, undone, undoMs, holdOnServer, problems]);
  useEffect(() => {
    const stopped = batch.filter((id) => problems[id]);
    if (!stopped.length) return;
    setBatch((b) => b.filter((id) => !problems[id]));
    releaseHolds(stopped);
  }, [batch, problems, releaseHolds]);
  const batchRef = useRef<string[]>([]);
  useEffect(() => { batchRef.current = batch; });
  const wasCapturing = useRef(false);
  useEffect(() => {
    if (capturing === wasCapturing.current) return;
    wasCapturing.current = capturing;
    const ids = batchRef.current;
    if (!ids.length) return;
    if (capturing) { holdOnServer(ids, CAPTURE_HOLD_SECONDS); return; }
    const at = Date.now();
    for (const id of ids) heldAt.current.set(id, at);
    holdOnServer(ids, holdSeconds(undoMs));
  }, [capturing, undoMs, holdOnServer]);
  useEffect(() => {
    if (!capturing) return;
    const timer = setInterval(() => holdOnServer(batchRef.current, CAPTURE_HOLD_SECONDS), captureRenewMs);
    return () => clearInterval(timer);
  }, [capturing, captureRenewMs, holdOnServer]);
  const commitRef = useRef<(ids: string[]) => Promise<void>>(async () => {});
  commitRef.current = async (ids: string[]) => {
    const version = epoch.current;
    setBatch((b) => b.filter((id) => !ids.includes(id)));
    const looked = await Promise.all(ids.map(async (id) => {
      const sibling = elsewhere.some((p) => p.id === id);
      const answer: PreviewAnswer | null = await api(`/api/account/scans/${id}/preview`).catch(() => null);
      return { id, answer, sibling };
    }));
    if (version !== epoch.current || !sessionCurrent.current) return;
    const ok: string[] = [], kept: Record<string, PhotoProblem> = {}, again: string[] = [];
    const waitAgain = (id: string) => {
      if ((waits.current.get(id) ?? 0) >= 2) return false;
      waits.current.set(id, (waits.current.get(id) ?? 0) + 1); again.push(id); return true;
    };
    for (const { id, answer, sibling } of looked) {
      if (!answer || answer.preview?.status !== "ready" || answer.preview.original || manualOnly.has(id)) {
        if (sibling && answer && ["busy", "not-started"].includes(answer.preview?.status ?? "") && waitAgain(id)) continue;
        releaseHolds([id]);
        if (sibling) { siblingChecked(id, answer?.preview?.original ? "review" : "stopped"); continue; }
        if (answer?.preview?.original || manualOnly.has(id)) continue;
        held.current.delete(id); continue;
      }
      const check = answer.photoCheck;
      if (check?.state === "done" && check.problem) kept[id] = check.problem;
      else if (check?.state === "pending") waitAgain(id);
      else ok.push(id);
    }
    if (Object.keys(kept).length) setProblems((p) => ({ ...p, ...kept }));
    if (again.length) {
      const at = Date.now();
      for (const id of again) heldAt.current.set(id, at);
      setBatch((b) => [...b, ...again.filter((id) => !b.includes(id))]);
      holdOnServer(again, holdSeconds(undoMs));
    }
    setTried((t) => new Set([...t, ...ids.filter((id) => !again.includes(id))]));
    if (ok.length) await send(ok);
  };
  useEffect(() => {
    if (!batch.length || capturing) return;
    const dueOf = (id: string) => (heldAt.current.get(id) ?? Date.now()) + undoMs;
    const next = Math.min(...batch.map(dueOf));
    const timer = setTimeout(() => {
      const now = Date.now();
      const due = batch.filter((id) => dueOf(id) <= now + 5);
      if (due.length) void commitRef.current(due);
    }, Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [batch, capturing, undoMs]);
  async function undo() {
    const ids = batch, version = epoch.current;
    for (const id of ids) undoneSynced.current.add(id);
    keepUndone(ids);
    setBatch([]);
    const notSent = (n: number) => (n === 1 ? "Not sent. The page waits here. Open it to send it." : "Not sent. The pages wait here. Open one to send it.");
    setMessage({ text: notSent(ids.length), failed: false });
    const released = await unholdOnServer(ids);
    if (version !== epoch.current || !sessionCurrent.current || !released) return;
    const already = ids.filter((id) => !released.includes(id));
    if (!already.length) return;
    markSent(new Set(already));
    const fresh = await load().catch(() => null);
    if (version !== epoch.current) return;
    const numbers = already.map((id) => fresh?.photos.find((p) => p.id === id)?.pageNumber).filter((n): n is number => Boolean(n)).sort((a, b) => a - b);
    const named = numbers.length === already.length
      ? `${numbers.length === 1 ? "Page" : "Pages"} ${numbers.length < 2 ? numbers[0] : `${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`} ${numbers.length === 1 ? "was" : "were"} already sent for marking.`
      : `${already.length === 1 ? "1 page was" : `${already.length} pages were`} already sent for marking.`;
    const kept = ids.length - already.length;
    setMessage({ text: kept ? `${named} ${notSent(kept)}` : named, failed: false });
  }

  // External (Mobile browsers): <input type='file' capture> photos are not saved to the camera roll, so warn via beforeunload while uploads remain queued.
  const queued = uploads.some((u) => u.status === "waiting" || u.status === "uploading");
  useEffect(() => {
    if (!queued) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [queued]);

  const duplicateTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    if (capturing) return;
    for (const u of uploads) {
      if (u.status !== "refused" || u.reason !== "duplicate" || duplicateTimers.current.has(u.key)) continue;
      const version = epoch.current;
      duplicateTimers.current.set(u.key, setTimeout(() => {
        duplicateTimers.current.delete(u.key);
        if (version !== epoch.current) return;
        if (!uploadsRef.current.some((x) => x.key === u.key && x.status === "refused" && x.reason === "duplicate")) return;
        dropUrl(u.key);
        putUploads(uploadsRef.current.filter((x) => x.key !== u.key));
      }, duplicateMs));
    }
  }, [uploads, capturing, dropUrl, putUploads, duplicateMs]);
  useEffect(() => () => { for (const t of duplicateTimers.current.values()) clearTimeout(t); duplicateTimers.current.clear(); }, []);
  function takeInstead(key: string) {
    const u = uploadsRef.current.find((x) => x.key === key);
    if (!u?.replaceable) return;
    const old = u.replaceable;
    const timer = duplicateTimers.current.get(key);
    if (timer) { clearTimeout(timer); duplicateTimers.current.delete(key); }
    setBatch((b) => b.filter((id) => id !== old));
    releaseHolds([old]);
    putUploads(retireUploads(old, key));
    patchUpload(key, { status: "waiting", reason: undefined, replaceOf: old, target: undefined, replaceable: undefined, page: undefined, reservation: undefined });
    pump();
  }
  const retakeInput = (t: StackTile): "camera" | "library" => (t.uploadKey && uploads.find((u) => u.key === t.uploadKey)?.source !== "camera" ? "library" : "camera");

  useEffect(() => {
    const update = () => {
      const on = navigator.onLine !== false;
      setOnline(on);
      if (!on) return;
      const failed = uploadsRef.current.filter((u) => u.status === "refused" && u.reason === "unavailable");
      if (!failed.length) return;
      putUploads(uploadsRef.current.map((u) => (failed.includes(u) ? { ...u, status: "waiting" as const, reason: undefined } : u)));
      pumpRef.current();
    };
    update();
    window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, [putUploads]);

  function dropUploads(gone: (u: Local) => boolean, saved = false) {
    const dropped = uploadsRef.current.filter(gone).map((u) => u.key);
    if (!dropped.length) return;
    dropped.forEach(dropUrl);
    if (!saved) setShots((s) => s.filter((key) => !dropped.includes(key)));
    putUploads(uploadsRef.current.filter((u) => !dropped.includes(u.key)));
  }
  const reviewActions = { refresh: load, getViewVersion: () => epoch.current, onDone: (id: string, action: "request" | "delete") => {
    if (listFlight.current) listFlight.current.again = listFlight.current.stale = true;
    dropUploads((u) => u.reservation === id);
    setListing((l) => l && { ...l, reviewOffers: l.reviewOffers?.flatMap((o) => o.photo_id !== id ? [o] : action === "request" ? [{ ...o, requested: true }] : []) });
  } };

  async function remove(t: StackTile) {
    const version = epoch.current;
    if (!sessionCurrent.current) return;
    setSheet(null);
    if (t.uploadKey) {
      const reservation = uploadsRef.current.find((u) => u.key === t.uploadKey)?.reservation;
      if (reservation) void api(`/api/account/scans/${reservation}`, { method: "DELETE" }).then(() => { reviewActions.onDone(reservation, "delete"); return load(); }).catch(() => {});
      return dropUploads((u) => u.key === t.uploadKey);
    }
    if (!t.photoId) return;
    try {
      await api(`/api/account/scans/${t.photoId}`, { method: "DELETE" });
      if (version !== epoch.current || !sessionCurrent.current) return;
      dropUrl(t.photoId);
      setBatch((b) => b.filter((id) => id !== t.photoId));
      setMessage({ text: "Photo deleted.", failed: false });
      wakeAll();
      await load();
    } catch { if (version === epoch.current && sessionCurrent.current) setMessage({ text: "We could not delete this photo. Try again.", failed: true }); }
  }

  function pushEntry() {
    if (entry.current) return;
    try { history.pushState({ ...((history.state as Record<string, unknown> | null) ?? {}), [CAPTURE_ENTRY]: true }, ""); entry.current = true; } catch {}
  }
  function scan(which: "camera" | "library" = "camera", from = "dock") {
    opener.current = from;
    setShots([]); setAnnounce(""); setCapturing(true);
    if (phone) { capturingRef.current = true; pushEntry(); }
    open(which);
  }
  useEffect(() => { capturingRef.current = phone && capturing; shotsRef.current = shots; });
  useEffect(() => () => pickWatch.current?.(), []);
  function done() {
    pickFromCapture.current = false;
    capturingRef.current = false;
    setCapturing(false);
    if (!tipsSeen) { tipsFlag.write(); setTipsDone(true); }
  }
  const doneRef = useRef(done);
  useEffect(() => { doneRef.current = done; });
  useEffect(() => {
    if (!(phone && capturing)) {
      if (entry.current) { entry.current = false; if (ownEntry()) history.back(); }
      return;
    }
    const pop = () => { if (entry.current && !ownEntry()) { entry.current = false; doneRef.current(); } };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [phone, capturing]);
  const captureShown = phone && capturing && !(loadFailed && !listing);
  useEffect(() => {
    if (!captureShown) return;
    const html = document.documentElement;
    html.classList.add(CAPTURE_CLASS);
    return () => html.classList.remove(CAPTURE_CLASS);
  }, [captureShown]);
  const wasShown = useRef(false);
  useEffect(() => {
    if (captureShown) { wasShown.current = true; closeButton.current?.focus(); return; }
    if (!wasShown.current) return;
    wasShown.current = false;
    const back = document.querySelector<HTMLElement>(`[data-capture-opener="${opener.current}"]`) ?? document.querySelector<HTMLElement>('[data-capture-opener="dock"]');
    back?.focus();
  }, [captureShown]);

  const retakeKey = (t: StackTile) => t.photoId ?? t.uploadKey;
  const room = roomNote(stack);
  const problemTiles = tiles.filter((t) => t.status === "ready" && t.photoId && problems[t.photoId]);
  const offers = openOffers(listing?.reviewOffers ?? [], uploads, retaken);
  const helpOf = (t: StackTile) => (t.status === "refused" || problemTiles.includes(t) ? photoHelp(t, uploads, photos, child) : null);
  const offerOf = (t: StackTile) => offerFor(t, uploads, offers);
  const fixes = [...stack.addingTiles.filter((t) => t.retake).reverse(), ...stack.refused.filter((t) => !offerOf(t)?.requested), ...problemTiles];
  const ownFixes = fixes.filter((t) => !uploads.find((u) => u.key === t.uploadKey)?.kept?.owner);
  const fix = fixes.length ? fixes[retakeAt % fixes.length] : null;
  const tipFor = (t: StackTile) => t.status === "refused" ? retakeGuidance(readRetakeCause(t.retakeCause)) : undefined;
  const fixTip = fix ? tipFor(fix) : undefined;
  const cardOffers = fixes.map(offerOf).filter((o) => o && !o.requested && !o.placed);
  const fixHelp = fix && helpOf(fix), fixOffer = fix ? cardOffers.find((o) => o === offerOf(fix)) : undefined;
  const manual = stack.readyIds.filter((id) => !auto || (!batch.includes(id) && (manualOnly.has(id) || undone.has(id) || Boolean(problems[id]) || tried.has(id))));
  const plain = manual.filter((id) => !problems[id]);
  const teamPages = photos.filter((p) => p.teamReview && plain.includes(p.id)).length;

  const fixKind = (t: StackTile): FixKind => t.refusal === "check-timeout" ? "check" : t.uploadKey && SENDING_PROBLEMS.includes(t.refusal ?? "") ? "upload" : "retake";
  const siblingOpen = (p: SiblingPhoto) => checks && (p.check === "review" || p.check === "stopped" || (p.check === "ready" && !sending && !batch.includes(p.id) && (undone.has(p.id) || tried.has(p.id) || Boolean(problems[p.id]))));
  const siblingLine = (p: SiblingPhoto) => {
    const page = p.page ? `Page ${p.page}` : "A page";
    if (p.check === "review") return `Open ${p.child}'s pages to send ${p.page ? `page ${p.page}` : "this photo"} for team review.`;
    if (p.check === "sent") return `${page} went to ${p.child}'s pages and is sent for marking.`;
    return `${page} went to ${p.child}'s pages.${siblingOpen(p) ? ` Open them to ${p.check === "ready" && !problems[p.id] ? "send" : "check"} it.` : ""}`;
  };
  const uploading = stack.addingTiles.filter((t) => uploads.find((u) => u.key === t.uploadKey)?.status !== "uploaded").length;
  const waiting = waitLine({
    uploading: online ? uploading : 0,
    checking: stack.counts.checking - uploading + (siblingChecking ? elsewhere.filter((p) => p.check === "checking").length : 0),
    unsent: stack.readyIds.length - manual.length + (sending ? plain.length : 0) + (checks ? elsewhere.filter((p) => p.check === "ready" && !siblingOpen(p)).length : 0),
  });
  const titleOf = (id: string) => tiles.find((t) => t.photoId === id)?.title;
  const latest = [...new Map(photos.filter((p) => titleOf(p.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((p) => [p.pageId, p])).values()];
  const sentPages = latest.filter((p) => p.sentAt).map((p) => ({ id: p.id, state: marking ? markState(p.marks) : "marking" }));
  const unfinished = sentPages.filter((p) => p.state === "unfinished");
  const ownSteps = [
    plain.length > 0 && !sending && `${plain.length === 1 ? `${titleOf(plain[0])} is` : `${plain.length} pages are`} not sent for marking. Tap the Send button.`,
    unfinished.length > 0 && (unfinished.length === 1 ? `${titleOf(unfinished[0].id)} looks unfinished. Scan it again when it is done.` : `${unfinished.length} pages look unfinished. Scan them again when they are done.`),
  ].filter((step): step is string => Boolean(step));
  const ownOpen = uploading > 0 || stack.counts.checking > 0 || stack.readyIds.length > 0 || ownFixes.length > 0 || ownSteps.length > 0 || Boolean(unkeptNote) || offers.some((o) => !o.requested && !o.placed);
  const stillOpen = leftOpen.filter((c) => c.id !== child);
  const steps = [...ownSteps, ...elsewhere.filter(siblingOpen).map(siblingLine), ...stillOpen.map((c) => `${c.name} still has pages to finish. Open ${c.name}'s pages.`)];
  const sentElsewhere = elsewhere.some((p) => p.check === "sent");
  const sentCount = sentPages.filter((p) => p.state === "marking").length;
  const teamCount = sentPages.filter((p) => p.state === "team").length + offers.filter((o) => o.requested && !o.placed).length;
  const savedCount = latest.filter((p) => !p.sentAt && !offers.some((o) => !o.placed && (o.photo_id === p.id || (o.requested && o.retake_of === p.id)))).length;
  const somethingWaits = sentCount + teamCount + savedCount > 0 || elsewhere.length > 0;
  const focusWaits = phone && focus?.childId === child && !shots.length;
  const mayClose = listing && online && !loadFailed && !message?.failed && !ownOpen && !fixes.length && !waiting && !steps.length && !focusWaits && somethingWaits;
  const closing = mayClose ? closeLine({ child: childrenList.length > 1 ? name : null, marking, emails: emailsMarks, sent: sentCount, team: teamCount, saved: savedCount, sentElsewhere }) : null;
  function showChild(next: string) {
    const left = [...(listing ? stillOpen : leftOpen), ...(ownOpen ? [{ id: child, name }] : []), ...elsewhere.filter((p) => checks && p.check !== "sent").map((p) => ({ id: p.childId, name: p.child }))];
    uploadsRef.current.forEach(release);
    clearAll();
    setLeftOpen([...new Map(left.map((c) => [c.id, c])).values()]);
    setChild(next);
  }

  const retakeWords = (t: StackTile) => `Retake ${t.label.split(", ")[0].toLowerCase()}`;
  const dockRetake = phone && fix?.photoId && fix.status !== "checking" ? fix : null;
  const canSend = checks && plain.length > 0;
  const retryCheck = (id: string) => {
    blurSince.current.delete(id);
    asked.current.delete(id); busyAsked.current.delete(id);
    setFailedChecks((s) => { const next = new Set(s); next.delete(id); return next; });
    if (failedChecks.has(id) && listing?.photos.find((p) => p.id === id)?.check === "checking") return;
    asked.current.set(id, Date.now());
    const version = epoch.current;
    void api(`/api/account/scans/${id}/preview`, { method: "POST", headers: { "Content-Type": "application/json" } })
      .then(() => { if (version === epoch.current) return load(); })
      .catch(() => { if (version === epoch.current) setFailedChecks((s) => new Set(s).add(id)); });
  };
  const fixAction = (t: StackTile, { className = "btn", retake = retakeWords(t) }: { className?: string; retake?: string } = {}) => {
    if (t.status === "checking") return null;
    if (t.refusal === "check-timeout" && t.photoId) return <button type="button" className={className} onClick={() => retryCheck(t.photoId!)}>Retry</button>;
    if (t.uploadKey && NOT_THE_PHOTO.includes(t.refusal ?? "")) return <button type="button" className={className} onClick={() => { patchUpload(t.uploadKey!, { status: "waiting", reason: undefined }); pump(); }}>{t.retake ? "Retry" : "Try again"}</button>;
    if (t.refusal === "frequency" || t.refusal === "daily" || t.refusal === "quota" || t.refusal === "duplicate") return null;
    if (!phone) return null;
    const input = retakeInput(t);
    return <button type="button" className={className} onClick={() => open(input, retakeKey(t))}>{t.uploadKey ? input === "camera" ? "Retake" : "Choose another photo" : retake}</button>;
  };

  const selectedPhoto = openTile ? photos.find((p) => p.id === openTile.photoId) : undefined;
  const openPageId = selectedPhoto?.pageId;
  const openState = openTile?.status === "sent" && marking ? markState(selectedPhoto?.marks) : null;
  const readyTitle = checkProblem?.photo === openTile?.photoId ? "Check this photo."
    : selectedPhoto?.teamReview ? "Our team can check this photo." : "We can read this page.";
  const sheetTip = openTile && tipFor(openTile);
  const sheetImage = openTile ? (fullImage && fullImage.id === openTile.photoId ? fullImage.url : thumbOf(openTile)) : undefined;
  const tileSheet = openTile && <Sheet label={openTile.title} opener={sheet?.kind === "tile" ? sheet.opener : undefined} onClose={() => setSheet(null)}>
    <div className="scan-sheet-ph">{sheetImage ? <Image unoptimized width={600} height={800} src={sheetImage} alt={`Photo of ${openTile.title} for ${name}`} /> : <span className="scan-ph-empty" />}</div>
    <p className="scan-sheet-page">{openTile.title}</p>
    {openTile.status === "refused" && openTile.refusal ? <>
      {sheetTip ? <h2>{sheetTip}</h2> : <>
        <h2>{refusalCopy(openTile.refusal).title}</h2>
        <p>{refusalCopy(openTile.refusal).action}</p>
      </>}
      {openTile.refusal === "check-timeout" && openTile.photoId ? <button type="button" className="btn" onClick={() => { retryCheck(openTile.photoId!); setSheet(null); }}>Retry</button> : openTile.uploadKey && NOT_THE_PHOTO.includes(openTile.refusal ?? "")
        ? <button type="button" className="btn" onClick={() => { patchUpload(openTile.uploadKey!, { status: "waiting", reason: undefined }); setSheet(null); pump(); }}>{openTile.retake ? "Retry" : "Try again"}</button>
        : phone && <button type="button" className="btn" onClick={() => open(retakeInput(openTile), retakeKey(openTile))}>{retakeInput(openTile) === "library" ? "Choose another photo" : "Take another photo"}</button>}
      {!phone && <p className="small">Take it again with your phone. The page waits there.</p>}
    </> : openTile.hint === "offline" ? <>
      <h2>This photo is waiting for a connection.</h2>
      <p>Keep this page open. It sends when you are back online.</p>
    </> : openTile.status === "waiting" ? <>
      <h2>{openTile.hint === "room" ? "There is no room for this photo yet." : "This photo is waiting its turn."}</h2>
      <p>{roomNote(stack) ?? "It keeps its place and goes on its own."}</p>
    </> : <>
      <h2>{openTile.status === "ready" ? readyTitle : openTile.status === "sent" ? SENT_TITLES[openState ?? "marking"] : openTile.status === "unavailable" ? "We cannot check pages of this printing yet." : openTile.status === "saved" ? "Photo saved." : "We are checking this page."}</h2>
      {openTile.status === "unavailable" && <p>The photo stays here.</p>}
      {openState === "unfinished" && <>
        <p>Some answers look empty. Scan the page again when it is finished.</p>
        {phone && <button type="button" className="btn" onClick={() => { setSheet(null); scan("camera", `strip:${openTile.pageId ?? openPageId}`); }}>Scan it again</button>}
      </>}
      {openTile.status === "sent" && (marking && openTile.photoId ? <Link className="btn ghost" href={`/account/scan/results/${openTile.photoId}`}>View page results</Link> : <p>Marking is not ready yet. The page waits here.</p>)}
      {openTile.status === "ready" && openTile.photoId && manual.includes(openTile.photoId) && !problems[openTile.photoId] && <button type="button" className="btn" disabled={sending} onClick={() => { const id = openTile.photoId!; setSheet(null); void send([id]); }}>Send for marking</button>}
    </>}
    {checks && openTile.photoId && openTile.status === "ready" && <ScanPreview key={openTile.photoId} photo={openTile.photoId} child={name}
      onRetake={phone ? () => open(retakeInput(openTile), retakeKey(openTile)) : undefined}
      onSendAnyway={sending ? undefined : () => { const id = openTile.photoId!; setSheet(null); setProblems((p) => { const { [id]: _gone, ...rest } = p; void _gone; return rest; }); void send([id]); }}
      onProblem={onCheckProblem} />}
    <div className="scan-sheet-actions">
      {(openTile.photoId || openTile.uploadKey) && openTile.status !== "adding" && <button type="button" className="scan-link" onClick={() => void remove(openTile)}>Delete this photo</button>}
      <button type="button" className="scan-link" data-first-focus={openTile.status === "refused" ? undefined : true} onClick={() => setSheet(null)}>Close</button>
    </div>
  </Sheet>;

  const notice = sheet?.kind === "notice" && <Sheet label="Before you take a photo" onClose={() => { replacing.current = null; setSheet(null); }}>
    <h2>Before you take a photo</h2>
    <p>We keep one private page photo for up to 90 days. We remove photo details such as the location. We do not keep the original camera file.</p>
    <p>We check each photo as soon as you take it. To do that, we send the whole page photo to an AI service. Your child&apos;s first name and the printed page code can be in the photo.</p>
    <p>You and our admin team can view the photo. You can delete it sooner. We keep marks and the AI&apos;s reading of written answers until your family account is deleted. <Link href="/privacy">Read about privacy</Link>.</p>
    {acknowledged
      ? <button type="button" className="btn" onClick={() => setSheet(null)}>Close</button>
      : <button type="button" className="btn" onClick={() => acknowledge(sheet.then)}>Got it</button>}
  </Sheet>;

  const names = childrenList.map((c) => c.first_name);
  const siblings = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : null;
  const tipList = <ul className="scan-tips">
    <li>{ICONS.fold}<span><b>Open the book flat</b></span></li>
    <li>{ICONS.light}<span><b>Good light, no flash</b>Keep your hand&apos;s shadow off the page. If you see a shiny patch, tilt the book or step to the side.</span></li>
    <li>{ICONS.corners}<span><b>Fill the photo with the page</b>Hold the phone close, with the corners and the small code in view.</span></li>
    <li>{ICONS.camera}<span><b>Snap all your pages, then tap Done</b>Already took photos? Tap Upload existing photos and choose several at once.</span></li>
    <li>{ICONS.anyOrder}<span><b>Any order is fine</b>{checks ? <>We&apos;ll tell you if a page needs a retake.</> : <>We keep the photos to mark {name}&apos;s work later.</>}</span></li>
    {siblings && <li>{ICONS.check}<span><b>Scanning for {siblings}?</b>Snap any page. Each one goes to the right child.</span></li>}
  </ul>;
  const tipsSheet = sheet?.kind === "add" && <Sheet label="How to scan" onClose={() => setSheet(null)}>
    <h2>How to scan</h2>
    {tipList}
    <p className="small">Photos are private and kept for 90 days. <button type="button" className="scan-link" onClick={() => setSheet({ kind: "notice", then: null })}>More about photos</button></p>
    <button type="button" className="btn" data-first-focus onClick={() => setSheet(null)}>Close</button>
  </Sheet>;

  const howTo = <button type="button" className="scan-link" onClick={() => setSheet({ kind: "add" })}>How to scan</button>;

  const childPicker = childrenList.length > 1 && !capturing && <label className="scan-child"><span>Showing:</span>
    <span className="scan-child-pick">
      <select value={child} disabled={uploads.some((u) => u.status !== "refused" || u.reason === "unavailable") || sending || batch.length > 0} onChange={(e) => showChild(e.target.value)}>
        {childrenList.map((c) => <option key={c.id} value={c.id}>{c.first_name}</option>)}
      </select>
      <span aria-hidden="true">▾</span>
    </span>
  </label>;

  const inputs = phone && <>
    <input ref={camera} hidden aria-label="Take a photo of a page" type="file" accept="image/jpeg,image/png,image/webp,image/heic" capture="environment" onChange={(e) => { add(e.target.files, "camera"); e.target.value = ""; }} />
    <input ref={library} hidden aria-label="Choose photos of pages" type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic" onChange={(e) => { add(e.target.files, "library"); e.target.value = ""; }} />
  </>;

  const addClass = `btn${dockRetake || canSend ? " ghost" : ""}`;
  const addPhotos = phone && <>
    <div className="scan-dock-row">
      <button type="button" className={addClass} data-capture-opener="dock" disabled={!child} onClick={() => scan()}>{ICONS.camera}Take photos</button>
      <button type="button" className={addClass} data-capture-opener="dock-library" aria-describedby="scan-several" disabled={!child} onClick={() => scan("library", "dock-library")}>{ICONS.photos}Upload existing photos</button>
    </div>
    <p id="scan-several" className="small">You can upload several photos at once.</p>
  </>;

  const status = message && <p role={message.failed ? "alert" : "status"} className={`acct-alert${message.failed ? "" : " acct-saved"}`}>{message.text}</p>;
  const offline = !online && <p role="alert" className="scan-offline">You are offline. Keep this page open: your photos send when you are back online.</p>;
  const focusLine = phone && focus && focus.childId === child && <p className="scan-focus">Take a photo of {focus.label}.</p>;
  const siblingNote = (list: SiblingPhoto[]) => list.length > 0 && <p className="scan-spread-note" role="status">{list.map(siblingLine).join(" ")}</p>;
  const guidance = <>
    {waiting && <p className="scan-still" role="status">{waiting}</p>}
    {steps.length > 0 && <div className="scan-still is-step" role="status">{steps.map((step) => <p key={step}>{step}</p>)}</div>}
    {closing && <p className="scan-still" role="status">{closing}</p>}
  </>;
  const duplicatesNote = stack.duplicates.length > 0 && <div className="scan-dup" role="status">
    {stack.duplicates.map((t) => {
      const swap = t.replaceable && !photos.some((p) => p.id === t.replaceable && p.sentAt) ? t.replaceable : null;
      return <p key={t.key} className="scan-spread-note">{duplicateNote(t)}{swap && <> <button type="button" className="scan-link" onClick={() => takeInstead(t.key)}>Use this new photo instead</button></>}</p>;
    })}
  </div>;
  const undoBar = batch.length > 0 && <div className="scan-undo" role="status">
    <span><i aria-hidden="true">{ICONS.check}</i>{batch.length === 1 ? "1 page sends for marking in a moment" : `${batch.length} pages send for marking in a moment`}</span>
    <button type="button" className="scan-link" onClick={() => void undo()}>Undo</button>
  </div>;

  if (loadFailed && !listing) {
    return <div className="scan-pages">{childPicker}<p role="alert" className="acct-alert">We cannot load photos. Try again.</p>
      <button type="button" className="btn ghost" onClick={() => void load().catch(() => setLoadFailed(true))}>Try again</button></div>;
  }

  if (captureShown) {
    type Shot = { key: string; n: number; state: "busy" | "added" | "stuck" | "retake"; thumb?: string; note?: string; tile?: StackTile };
    const shotOf = (key: string, n: number): Shot => {
      const failed = stack.refused.find((t) => t.uploadKey === key || (t.photoId !== null && t.photoId === landed[key]));
      if (failed) return { key, n, state: SENDING_PROBLEMS.includes(failed.refusal ?? "") ? "stuck" : "retake", thumb: (landed[key] && thumbs[landed[key]]) || thumbs[key], note: failed.reason ?? undefined, tile: failed };
      if (landed[key]) return { key, n, state: "added", thumb: thumbs[landed[key]] || thumbs[key] };
      const sending = stack.addingTiles.find((t) => t.uploadKey === key);
      if (sending) return sending.hint === "offline" ? { key, n, state: "stuck", thumb: thumbs[key], note: sending.reason ?? undefined, tile: sending } : { key, n, state: "busy", thumb: thumbs[key] };
      const id = landed[key];
      return { key, n, state: "added", thumb: (id && thumbs[id]) || thumbs[key] };
    };
    const list = shots.map((k, i) => shotOf(k, i + 1));
    const head = strip ? `${strip.day}, ${strip.tiles.filter((t) => t.state !== "todo").length} of ${strip.tiles.length}` : list.length === 1 ? "1 photo" : `${list.length} photos`;
    const shotLabel = (s: Shot) => `Photo ${s.n}, ${s.state === "busy" ? "sending" : s.state === "added" ? "added" : s.state === "retake" ? `needs another photo${s.note ? `, ${s.note.toLowerCase()}` : ""}` : (s.note ?? "not sent").toLowerCase()}`;
    return <div className="scan-pages is-capture">
      {inputs}
      <div className="scan-cam scan-tray" role="region" aria-label="Scan pages">
        <div className="scan-cam-top">
          <button ref={closeButton} type="button" className="scan-cam-x" onClick={done} aria-label="Close the camera"><span aria-hidden="true">✕</span></button>
          <p><b>{head}</b></p>
          <button type="button" className="scan-cam-done" onClick={done}>Done</button>
        </div>
        {offline}
        {siblingNote(elsewhere)}
        <div className="scan-tray-msg">
          <b>{list.length ? (list.length === 1 ? "1 photo taken" : `${list.length} photos taken`) : "Take a photo of the first page."}</b>
          <span>{list.some((s) => s.state === "retake") ? "Retake the marked photo now. Or tap Done to retake it later or get help." : list.length ? "Take the next page, or tap Done when you've finished." : "Fill the photo with the page, with all four corners in view."}</span>
        </div>
        <p className="sr-only" aria-live="polite">{announce}</p>
        {list.length > 0 && <ol className="scan-shots" aria-label="Photos taken">
          {list.map((s) => <li key={s.key} className={`is-${s.state}`}>
            <span className="scan-shot-ph" role="img" aria-label={shotLabel(s)}>
              {s.thumb ? <Image unoptimized width={240} height={320} src={s.thumb} alt="" /> : <span className="scan-ph-empty" />}
              {s.state !== "stuck" && <span className="scan-shot-flag" aria-hidden="true">{s.state === "added" ? ICONS.check : s.state === "retake" ? "!" : <span className="scan-spin" />}</span>}
            </span>
            {(s.state === "stuck" || s.state === "retake") && <span className="scan-shot-note">{s.note}</span>}
            {(s.state === "stuck" || s.state === "retake") && s.tile?.refusal && fixAction(s.tile, { className: "scan-link scan-shot-fix", retake: "Retake" })}
          </li>)}
        </ol>}
        <div className="scan-cam-foot">
          <button type="button" className="scan-tray-go" onClick={() => open("camera")}>{ICONS.camera}{list.length ? "Take next page" : "Take a photo"}</button>
          <button type="button" className="scan-tray-go" aria-describedby="scan-several" onClick={() => open("library")}>{ICONS.photos}Upload existing photos</button>
          <p id="scan-several">You can upload several photos at once.</p>
        </div>
      </div>
      {notice}
    </div>;
  }

  const noBook = listing !== null && !listing.pages.length && !photos.length;
  if (phone && listing && !tipsSeen && !tipsDone && !photos.length && !uploads.length && !listing.scanned?.length && !listing.reviewOffers?.length && !noBook) {
    return <div className="scan-pages is-start">
      {inputs}
      {listing.reviewOffers !== undefined && childPicker}
      {focusLine}
      <h2 className="scan-start-h">Scan pages in a few seconds</h2>
      {tipList}
      <p className="small scan-privacy-line">Photos are private and kept for 90 days. <button type="button" className="scan-link" onClick={() => setSheet({ kind: "notice", then: null })}>More about photos</button></p>
      {status}
      <div className="scan-dock">
        {addPhotos}
      </div>
      {notice}
    </div>;
  }

  const stripKeys = new Set(strip?.tiles.map((t) => t.tileKey).filter(Boolean));
  const others = stack.days.map((d) => ({ ...d, tiles: d.tiles.filter((t) => !stripKeys.has(t.key)) })).filter((d) => d.tiles.length);
  const group = (key: string, title: string, list: StackTile[], extra?: ReactNode, aside?: string) => <section key={key} className="scan-group" aria-label={title}>
    <div className="scan-group-h"><h2>{title}</h2>{aside && <span className="scan-count">{aside}</span>}</div>
    {extra}
    <ul className="scan-tiles">{list.map((t) => <Tile key={t.key} tile={t} reason={tipFor(t) ? null : undefined} thumb={thumbOf(t)} onOpen={openTileSheet} />)}</ul>
  </section>;
  const pageName = (p: StackPhoto) => { const d = listing?.pages.find((x) => x.id === p.pageId); return d?.name ? `Page ${p.pageNumber}, ${d.name}` : `Page ${p.pageNumber}`; };
  const stripTile = (t: StripTile) => <li key={t.pageId} className={`scan-strip-tile is-${t.state}`}>
    <button type="button" aria-label={t.label} data-capture-opener={`strip:${t.pageId}`} onClick={(event) => (t.tileKey ? openTileSheet(t.tileKey, event.currentTarget) : phone ? scan("camera", `strip:${t.pageId}`) : undefined)} disabled={!t.tileKey && (!phone || t.state === "scanned")}>
      <span className="scan-strip-page"><span className="scan-strip-glyph" aria-hidden="true">{STRIP_FACE[t.state].glyph}</span></span>
      <span className="scan-strip-n">Page {t.pageNumber}</span>
      <span className="scan-strip-w" aria-hidden="true">{t.state === "checking" && tiles.find((tile) => tile.key === t.tileKey)?.retake ? `Checking page ${t.pageNumber}…` : STRIP_FACE[t.state].word}</span>
    </button>
  </li>;
  const line = scoreLine(name, today);
  const historyThere = allPages.includes(child);

  return <div className={`scan-pages is-stack${phone ? "" : " is-desktop"}`}>
    {inputs}
    {childPicker}
    {offline}
    {focusLine}
    {noBook && <p className="scan-empty">No workbook to scan yet. Pages show here when {name}&apos;s first workbook arrives.</p>}
    {guidance}
    {room && <p className="scan-still" role="status">{room}</p>}
    {teamPages > 0 && <p className="scan-still">{teamPages === 1 ? "Our team can check the original photo. No retake needed." : `Our team can check ${teamPages} original photos. No retakes needed.`}</p>}
    <ScanManualReview offers={offers.filter((o) => !cardOffers.includes(o))} {...reviewActions} />
    {loadFailed && <p role="alert" className="acct-alert">We could not refresh the photos. <button type="button" className="scan-link" onClick={() => void load().catch(() => {})}>Retry</button></p>}
    {fix && <ScanRetakeCard tile={fix} thumb={thumbOf(fix)}
      heading={fixLine(fixKind(fix), fixes.filter((t) => t.status !== "checking" && fixKind(t) === fixKind(fix)).length)} next={fixes.length > 1 ? { position: (retakeAt % fixes.length) + 1, total: fixes.length, onClick: () => setRetakeAt((n) => n + 1) } : undefined}
      onOpen={(event) => openTileSheet(fix.key, event.currentTarget)} guidance={fixTip}
      problem={fix.photoId ? problems[fix.photoId] : undefined}>
      {fix.photoId && problems[fix.photoId]
        ? <div className="scan-check-actions">{phone && <button type="button" className="btn" onClick={() => open("camera", fix.photoId)}>Take again</button>}
          <button type="button" className="btn ghost" disabled={sending} onClick={() => { const id = fix.photoId!; setProblems((p) => { const { [id]: _gone, ...rest } = p; void _gone; return rest; }); void send([id]); }}>Send anyway</button></div>
        : fixAction(fix) ?? (!phone && <p className="small">Take it again with your phone. The page waits there.</p>)}
      {fixHelp && (!fixOffer || helped.has(fixHelp.id)) && <ScanTeamHelp key={fixHelp.id} {...fixHelp} received={helped.has(fixHelp.id)} onReceived={(id) => keepHelped([id])} />}
      {fixOffer && <ScanManualReview inCard offers={[fixOffer]} {...reviewActions} />}
    </ScanRetakeCard>}

    {shownStrip && <section className="scan-strip" aria-label={`${shownStrip.day} pages`}>
      <div className="scan-strip-h">
        <div className="scan-strip-day">
          <button type="button" className="scan-strip-step" aria-label="Previous day" disabled={!shownStrip.hasPrevious} onClick={() => stepDay(1)}><span aria-hidden="true">‹</span></button>
          <h2 ref={stripHeading} tabIndex={-1} aria-live="polite">{shownStrip.allDone ? "All pages of this workbook are done" : shownStrip.complete ? `${shownStrip.day} done` : shownStrip.day}{shownStrip.complete && <i className="scan-done-tick" aria-hidden="true">{ICONS.check}</i>}</h2>
          <button type="button" className="scan-strip-step" aria-label="Next day" disabled={shownStrip.back === 0} onClick={() => stepDay(-1)}><span aria-hidden="true">›</span></button>
        </div>
        <p className="scan-strip-count">{shownStrip.countText}</p>
      </div>
      <ul className="scan-strip-tiles">{shownStrip.tiles.map(stripTile)}</ul>
      {shownStrip.nextDay && <p className="small">Next: {shownStrip.nextDay}. Scan its pages when they are finished. Any order is fine.</p>}
      {(phone || (!shownStrip.complete && shownStrip.back === 0)) && <p className="small scan-strip-foot">{!shownStrip.complete && shownStrip.back === 0 && <span>Any order is fine.</span>}{phone && howTo}</p>}
    </section>}
    {strip && <ScanGaps gaps={strip.gaps} unplaced={stack.addingTiles.some((t) => !t.retake) || offers.some((o) => o.requested && !o.placed && o.page_number === null)} onOpen={openGap} />}
    {unkeptNote && <p className="scan-spread-note" role="status">{unkeptNote}</p>}
    {siblingNote(elsewhere.filter((p) => !siblingOpen(p)))}
    {duplicatesNote}
    {status}
    {!listing && <p className="small" role="status">Loading photos...</p>}

    {today.pages.length > 0 && <section className="scan-today" aria-label="Today's pages">
      <div className="scan-group-h"><h2>Today</h2></div>
      {marking && line && <p className="scan-score-line">{line}</p>}
      <ul className="scan-results">{today.pages.map((p) => <li key={p.id}>
        {marking
          ? <Link href={`/account/scan/results/${p.id}`}><span><b>{pageName(p)}</b><span className={p.marks?.complete && !p.marks.toPractise ? "is-good" : ""}>{pageScore(p.marks)}</span></span><span aria-hidden="true">›</span></Link>
          : <span className="scan-results-row"><b>{pageName(p)}</b><span>Sent for marking. Marking is not ready yet.</span></span>}
      </li>)}</ul>
      {marking && <p className="small">Questions to practise come back in the next workbook.{historyThere && <> <Link className="scan-link" href={allPagesPath(child)}>See all progress</Link></>}</p>}
    </section>}

    {stack.addingTiles.length > 0 && group("new", "New photos", stack.addingTiles, undefined, addingCount(stack))}
    {others.map((d) => group(d.key, d.label, d.tiles, undefined, d.tiles.length === 1 ? "1 photo" : `${d.tiles.length} photos`))}

    {marking && child && historyThere && <p className="small scan-all"><Link className="scan-link" href={allPagesPath(child)}>See all pages</Link></p>}

    {listing && !noBook && (phone || canSend) && <div className="scan-dock">
      {undoBar}
      {(dockRetake || canSend) && <div className="scan-dock-row">
        {dockRetake && <button type="button" className="btn" onClick={() => open("camera", dockRetake.photoId)}>{ICONS.camera}{retakeWords(dockRetake)}</button>}
        {canSend && <button type="button" className={`btn${dockRetake ? " ghost" : ""}`} disabled={sending} onClick={() => void send(plain)}>{sending ? "Sending..." : sendLabel(plain.length)}</button>}
      </div>}
      {addPhotos}
      {phone && !shownStrip && howTo}
    </div>}
    {tileSheet}
    {notice}
    {tipsSheet}
  </div>;
}
