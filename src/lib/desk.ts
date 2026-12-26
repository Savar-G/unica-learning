import { confirmedWorkbookDelivery } from "@/lib/workbook-delivery-access";
import { DESK_HOME } from "@/lib/desk-guard";
import type { DeliveryStore } from "@/lib/workbook-delivery";
import { hasOperation } from "@/lib/question-package";
import { heldReason } from "@/lib/maya";
import { teachingPackage } from "@/lib/maya-teaching";
import { operationText } from "@/lib/question-package-math";
import { isUuid, type PageImage, type QuestionBox, type WorkbookPage, type WorkbookStore, type WorkbookSummary } from "@/lib/workbook-content";

export { DESK_HOME };
export const DESK_COOKIE = "unica_desk";

export interface DeskLock {
  parentId: string;
  childId: string;
}

export const lockCookie = (parentId: string, childId: string) => `${parentId}.${childId}`;

export function readLock(value: string | undefined): DeskLock | null {
  const [parentId, childId, ...rest] = (value ?? "").split(".");
  return isUuid(parentId) && isUuid(childId) && rest.length === 0 ? { parentId, childId } : null;
}

export const DESK_ACCESS_STATES = ["closed", "open", "latent", "session_unknown"] as const;
export type DeskAccessState = (typeof DESK_ACCESS_STATES)[number];
export type DeskAccess = { state: "closed" } | { state: Exclude<DeskAccessState, "closed">; lock: DeskLock };

export function deskAccess(cookie: string | undefined, sessionParent: string | null, sessionKnown = true): DeskAccess {
  const lock = readLock(cookie);
  if (!lock) return { state: "closed" };
  if (!sessionKnown) return { state: "session_unknown", lock };
  return { state: sessionParent !== null && lock.parentId === sessionParent ? "open" : "latent", lock };
}

export type DeskArea = "desk" | "sign_in" | "api" | "page";

export function deskArea(pathname: string): DeskArea {
  const under = (base: string) => pathname === base || pathname.startsWith(`${base}/`);
  if (under(DESK_HOME) || under("/api/desk") || under("/auth")) return "desk";
  if (under("/sign-in") || under("/start")) return "sign_in";
  if (under("/api")) return "api";
  return "page";
}

export type DeskGate = "pass" | "to-desk" | "refuse";

export const DESK_GATE: { readonly [S in DeskAccessState]: { readonly [A in DeskArea]: DeskGate } } = {
  closed: { desk: "pass", sign_in: "pass", api: "pass", page: "pass" },
  latent: { desk: "pass", sign_in: "pass", api: "pass", page: "pass" },
  open: { desk: "pass", sign_in: "to-desk", api: "refuse", page: "to-desk" },
  session_unknown: { desk: "pass", sign_in: "pass", api: "refuse", page: "to-desk" },
};

export function deskGate(pathname: string, cookie: string | undefined, sessionParent: string | null, sessionKnown = true): DeskGate {
  return DESK_GATE[deskAccess(cookie, sessionParent, sessionKnown).state][deskArea(pathname)];
}

export interface ColumnsQuestion {
  kind: "add" | "subtract" | "multiply";
  operands: [number, number];
}

export interface DeskQuestion {
  number: number;
  box: QuestionBox;
  text: string | null;
  columns: ColumnsQuestion | null;
  held: boolean;
}

export interface DeskPage {
  number: number;
  dayLabel: string | null;
  type: string;
  image: PageImage | null;
  questions: DeskQuestion[];
}

export type DeskView =
  | { status: "no-workbook" }
  | { status: "awaiting-delivery" }
  | {
      status: "ready";
      workbooks: WorkbookSummary[];
      workbook: WorkbookSummary;
      pages: number[];
      page: DeskPage;
      notice: "not-this-child" | null;
      picked: number | null;
    };

const wholeNumber = (n: number) => Number.isSafeInteger(n) && n >= 0;
const bare = (s: string) => s.replace(/\s+/g, "");

function columnsOf(q: WorkbookPage["questions"][number]): ColumnsQuestion | null {
  if (q.content.status !== "found" || !hasOperation(q.content.package)) return null;
  const { text, operation } = q.content.package;
  const { kind, operands } = operation;
  if (kind !== "add" && kind !== "subtract" && kind !== "multiply") return null;
  if (bare(text).replace(/=\?$/, "") !== bare(operationText(operation))) return null;
  const [a, b] = operands;
  return wholeNumber(a) && wholeNumber(b) ? { kind, operands: [a, b] } : null;
}

const deskPage = (p: WorkbookPage): DeskPage => ({
  number: p.number, dayLabel: p.dayLabel, type: p.type, image: p.image,
  questions: p.questions.map((q) => ({
    number: q.number, box: q.box, text: q.content.status === "found" ? q.content.package.text : null, columns: columnsOf(q),
    held: q.content.status !== "found" || heldReason(teachingPackage(q.content.package)) !== null,
  })),
});

export async function deskView(
  store: WorkbookStore,
  o: { parentId: string; childId: string; workbookId?: string; page?: number; question?: number },
  delivery: Pick<DeliveryStore, "receipt">,
  now: number,
): Promise<DeskView> {
  const workbooks = (await store.childWorkbooks(o.childId)).filter((w) => w.parentId === o.parentId && w.childId === o.childId && w.status === "shipped");
  if (workbooks.length === 0) return { status: "no-workbook" };
  const asked = o.workbookId === undefined ? undefined : workbooks.find((w) => w.id === o.workbookId);
  const delivered = async (w: WorkbookSummary) => {
    const receipt = await delivery.receipt(w.id);
    return !!receipt && receipt.parentId === o.parentId && receipt.childId === o.childId
      && receipt.workbookId === w.id && receipt.number === w.number
      && confirmedWorkbookDelivery([receipt], [], o.childId, w.id, now) !== null;
  };
  let summary: WorkbookSummary | undefined;
  if (asked) summary = await delivered(asked) ? asked : undefined;
  else for (const w of workbooks) if (await delivered(w)) { summary = w; break; }
  if (!summary) return { status: "awaiting-delivery" };
  const index = await store.pageIndex(summary.id);
  const shown = index.find((p) => p.number === o.page) ?? index.find((p) => p.questions > 0) ?? index[0];
  const page = shown ? await store.page(summary.id, shown.number) : null;
  if (!await delivered(summary)) return { status: "awaiting-delivery" };
  if (!page) return { status: "no-workbook" };
  return {
    status: "ready",
    workbooks,
    workbook: summary,
    pages: index.map((p) => p.number),
    page: deskPage(page),
    notice: o.workbookId !== undefined && !asked ? "not-this-child" : null,
    picked: page.questions.some((q) => q.number === o.question) ? (o.question ?? null) : null,
  };
}

export interface TapArea {
  question: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

const percent = (part: number, whole: number) => Math.round((part / whole) * 100_000) / 1000;

export function tapAreas(page: DeskPage): TapArea[] {
  const image = page.image;
  if (!image) return [];
  return page.questions.map((q) => ({
    question: q.number,
    left: percent(q.box.x, image.width),
    top: percent(q.box.y, image.height),
    width: percent(q.box.width, image.width),
    height: percent(q.box.height, image.height),
  }));
}

export interface QuestionCrop {
  question: number;
  box: QuestionBox;
  imageWidth: number;
  left: number;
  top: number;
}

const overlaps = (a: QuestionBox, b: QuestionBox) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

export function questionCrop(page: DeskPage, question: number, margin = 16): QuestionCrop | null {
  const q = page.questions.find((x) => x.number === question);
  const image = page.image;
  if (!q || !image) return null;
  let left = Math.max(0, q.box.x - margin);
  let top = Math.max(0, q.box.y - margin);
  let right = Math.min(image.width, q.box.x + q.box.width + margin);
  let bottom = Math.min(image.height, q.box.y + q.box.height + margin);
  for (const other of page.questions) {
    if (other === q) continue;
    const o = other.box;
    const oRight = o.x + o.width;
    const oBottom = o.y + o.height;
    if (o.x >= right || oRight <= left || o.y >= bottom || oBottom <= top) continue;
    if (oRight <= q.box.x) left = Math.max(left, oRight);
    else if (o.x >= q.box.x + q.box.width) right = Math.min(right, o.x);
    else if (oBottom <= q.box.y) top = Math.max(top, oBottom);
    else if (o.y >= q.box.y + q.box.height) bottom = Math.min(bottom, o.y);
  }
  const box = { x: left, y: top, width: right - left, height: bottom - top };
  if (page.questions.some((other) => other !== q && overlaps(box, other.box))) return null;
  return { question, box, imageWidth: percent(image.width, box.width), left: -percent(box.x, box.width), top: -percent(box.y, box.height) };
}

export type LeaveResult =
  | { ok: true }
  | { ok: false; error: "invalid" | "not_set" | "unavailable" | "signed_out" | "bad_json" }
  | { ok: false; error: "wrong"; attemptsLeft: number }
  | { ok: false; error: "locked"; retryAt: number };

export type PageTokenResult = { status: "found"; childId: string; workbookId: string; page: number } | { status: "refused" };

export async function openPageToken(store: WorkbookStore, parentId: string, token: string): Promise<PageTokenResult> {
  const found = await store.pageByToken(token);
  if (!found || found.workbook.parentId !== parentId || found.workbook.status !== "shipped") return { status: "refused" };
  return { status: "found", childId: found.workbook.childId, workbookId: found.workbook.id, page: found.page };
}
