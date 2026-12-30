import { SCAN_REJECT_REASONS } from "@/lib/scan-states";

export const PRODUCT_EVENTS = {
  "app.crashed": { failure: false, alert: true },
  "assessment.invalid_attempt": { failure: true, alert: true },
  "scan.upload_committed": { failure: false, alert: false },
  "scan.upload_refused": { failure: false, alert: false },
  "scan.upload_failed": { failure: true, alert: true },
  "scan.send_accepted": { failure: false, alert: false },
  "scan.send_failed": { failure: true, alert: true },
  "scan.check_failed": { failure: true, alert: true },
  "scan.review_failed": { failure: true, alert: true },
  "scan.marking_complete": { failure: false, alert: false },
  "scan.marking_team_pending": { failure: false, alert: false },
  "scan.team_mark_saved": { failure: false, alert: false },
  "scan.team_mark_failed": { failure: true, alert: true },
  "scan.marking_deferred": { failure: false, alert: false },
  "scan.marking_failed": { failure: true, alert: true },
  "scan.recovery_failed": { failure: true, alert: true },
  "maya.memory_read": { failure: false, alert: false },
  "maya.started": { failure: false, alert: false },
  "maya.ended": { failure: false, alert: false },
  "maya.safety_flagged": { failure: false, alert: false },
  "maya.failed": { failure: true, alert: true },
  "maya.recovery_failed": { failure: true, alert: true },
  "maya.worker_failed": { failure: true, alert: true },
  "maya.voice_provider_failed": { failure: true, alert: true },
  "maya.voice_provider_retry": { failure: false, alert: false },
  "maya.wrong_math": { failure: false, alert: false },
  "maya.live_report": { failure: false, alert: false },
  "contact.received": { failure: false, alert: true },
  "family.deleted": { failure: false, alert: true },
  "feedback.received": { failure: false, alert: false },
  "feedback.failed": { failure: true, alert: true },
  "dashboard.request_failed": { failure: true, alert: true },
  "workbook.job_failed": { failure: false, alert: true },
  "workbook.job_stalled": { failure: false, alert: true },
  "workbook.job_waiting": { failure: false, alert: true },
  "workbook.start_stalled": { failure: false, alert: true },
  "workbook.start_recovered": { failure: false, alert: true },
  "workbook.start_check_missed": { failure: true, alert: false },
  "workbook.start_check_failed": { failure: true, alert: false },
  "workbook.alert_check_failed": { failure: true, alert: false },
  "workbook.v2_book_failed": { failure: true, alert: true },
  "workbook.v2_start_failed": { failure: true, alert: true },
  "billing.lower_placement_hold": { failure: true, alert: true },
  "report_plan_busy": { failure: false, alert: false },
  "report_text_missing": { failure: true, alert: true },
  "report_preview_failed": { failure: true, alert: true },
  "report_plan_failed": { failure: true, alert: true },
  "report_rushed_retake": { failure: false, alert: true },
  "report_start_mismatch": { failure: true, alert: true },
} as const;
export type ProductCode = keyof typeof PRODUCT_EVENTS;
export interface ProductEvent { code: ProductCode; attributes: Record<string, string | number> }
export type ProductObserver = (event: ProductEvent) => void | Promise<void>;
const holder = globalThis as typeof globalThis & { __unicaProductObserver?: ProductObserver };
const LOWER_PLACEMENT_REASONS = ["retry", "customer_changed", "plan_found", "plan_started", "placement_unread", "restart_refused"] as const;
export const LIVE_NUMBERS = ["seconds", "childTurns", "mayaTurns", "replyMedianMs", "replyP95Ms", "stopP95Ms", "wordsP95Ms", "wrongMath", "uncheckedMath", "repeats", "stuck", "unheard", "checkIns", "drawings", "solved", "independent", "freshOffered", "freshRight", "modelErrors", "readerFailed", "rejoins"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROUTE = /^(?:\/[A-Za-z0-9_.[\]-]{1,40}){1,8}$/;
const ENUMS: Record<string, readonly string[]> = {
  mode: ["text", "voice"], kind: ["chat", "family", "admin_test"],
  flag: ["unsafe_request", "safety_concern", "safety_immediate"],
  status: ["pending", "busy", "off", "budget", "price-unverified", "attempts", "unfinished", "terminal", "unavailable"],
  step: ["upload", "send", "check", "marking", "profile", "learning", "note", "history", "safety", "stream", "chat", "voice", "usage", "stack", "schedule", "recovery", "model", "sheet_results", "sheet_results_lookup",
    "family", "books", "level", "snapshot", "position", "publish", "notice", "claims", "phase", "start", "read"],
  product: ["workbook", "parent_dashboard", "marking", "maya", "other"],
};

export function productEvent(code: ProductCode, input: Record<string, unknown> = {}): ProductEvent | null {
  if (!Object.hasOwn(PRODUCT_EVENTS, code)) return null;
  const attributes: ProductEvent["attributes"] = {};
  if (code === "maya.memory_read") {
    const { kind, status } = input;
    if ((kind !== "chat" && kind !== "family") || typeof status !== "string" ||
      !["ready", "off", "unavailable", "timeout"].includes(status)) return null;
    return { code, attributes: { kind, status } };
  }
  if (code === "maya.live_report") {
    if (typeof input.callId === "string" && UUID.test(input.callId)) attributes.callId = input.callId.toLowerCase();
    for (const key of LIVE_NUMBERS) {
      const value = input[key];
      if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000) attributes[key] = value;
    }
    return { code, attributes };
  }
  if (code === "app.crashed") {
    const { route } = input;
    if (typeof route === "string" && ROUTE.test(route) && !route.split("/").some((part) => UUID.test(part))) attributes.route = route;
    return { code, attributes };
  }
  if (code === "workbook.start_stalled") {
    const { count, oldestMinutes } = input;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 1 || count > 1_000_000
      || typeof oldestMinutes !== "number" || ![15, 60, 360, 1440].includes(oldestMinutes)) return null;
    return { code, attributes: { count, oldestMinutes } };
  }
  if (code === "workbook.start_recovered" || code === "workbook.start_check_missed" || code === "workbook.start_check_failed") {
    return { code, attributes };
  }
  for (const key of ["photoId", "callId"] as const) {
    if (typeof input[key] === "string" && UUID.test(input[key])) attributes[key] = input[key].toLowerCase();
  }
  for (const key of ["count", "scored", "pending", "total"] as const) {
    const value = input[key];
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000) attributes[key] = value;
  }
  for (const [key, values] of Object.entries(ENUMS)) {
    const value = input[key];
    if (typeof value === "string" && values.includes(value)) attributes[key] = value;
  }
  if (code === "billing.lower_placement_hold") {
    if (typeof input.cardId === "string" && UUID.test(input.cardId)) attributes.cardId = input.cardId.toLowerCase();
    const reason = LOWER_PLACEMENT_REASONS.find((value) => value === input.reason);
    if (reason) attributes.reason = reason;
  }
  if (code === "scan.upload_refused") {
    const reason = SCAN_REJECT_REASONS.find((value) => value === input.reason);
    if (reason) attributes.reason = reason;
  }
  return { code, attributes };
}
export function setProductObserver(observer: ProductObserver | null): void { holder.__unicaProductObserver = observer ?? undefined; }

export function monitorProduct(code: ProductCode, input: Record<string, unknown> = {}): void {
  const observer = holder.__unicaProductObserver;
  if (!observer) {
    try { if (Object.hasOwn(PRODUCT_EVENTS, code) && PRODUCT_EVENTS[code].failure) console.error(code); } catch { }
    return;
  }
  try {
    const event = productEvent(code, input);
    if (event) void Promise.resolve(observer(event)).catch(() => {});
  } catch { }
}

export function productAfter(schedule: (work: () => Promise<void>) => void, work: () => Promise<unknown>, code: ProductCode, attributes: Record<string, unknown> = {}): boolean {
  try {
    schedule(async () => {
      try { await work(); } catch { monitorProduct(code, attributes); }
    });
    return true;
  } catch { monitorProduct(code, { ...attributes, step: "schedule" }); return false; }
}
