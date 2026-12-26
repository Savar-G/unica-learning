import { PROBLEMS_PATH } from "@/lib/problems";
import { PRODUCT_EVENTS, productEvent, type ProductCode, type ProductEvent } from "@/lib/product-monitoring";

type AlertCode = { [K in ProductCode]: (typeof PRODUCT_EVENTS)[K]["alert"] extends true ? K : never }[ProductCode];
type Attributes = ProductEvent["attributes"];
type Place = "scans" | "maya" | "workbooks" | "feedback" | "tests" | "next-steps" | "crashes";
interface AlertCopy { level: "broken" | "waiting" | "fixed" | "note"; place: Place; text: (a: Attributes) => string }

const ICON = { broken: ":red_circle:", waiting: ":large_yellow_circle:", fixed: ":large_green_circle:", note: ":speech_balloon:" } as const;
const ADMIN = "https://unicalearning.com/admin";
const PLACES: Record<Place, { url: string; label: string }> = {
  scans: { url: `${ADMIN}/scans`, label: "Open marking" },
  maya: { url: `${ADMIN}/maya`, label: "Open Maya calls" },
  workbooks: { url: `${ADMIN}/workbooks`, label: "Open workbooks" },
  feedback: { url: `${ADMIN}/feedback`, label: "Open feedback" },
  tests: { url: `${ADMIN}/tests`, label: "Open tests" },
  "next-steps": { url: `${ADMIN}/next-steps`, label: "Open next steps" },
  crashes: { url: "https://unica-learning.sentry.io/issues/", label: "Open crash reports" },
};

const LOWER_PLACEMENT_ADVICE: Readonly<Record<string, string>> = {
  plan_found: "Stripe shows a plan for a child placed below Level 3. Deleting the family from admin would not cancel that plan. Check the plan in Stripe.",
  customer_changed: "The card's saved Stripe customer changed. Correct that mapping before pressing Start or Restart again. The hold is still in place.",
  retry: "The start hold could not be cleared. Press the same Start or Restart button again to retry the Stripe and card checks.",
  plan_started: "A plan started for a child placed below Level 3. Check the plan in Stripe.",
  placement_unread: "Placement could not be read after a plan started. Check the child’s newest placement, then check the plan in Stripe.",
  restart_refused: "The restart was refused because the child placed below Level 3. This attempt sent no plan start to Stripe. If an earlier start is still open, check it in Stripe.",
};
const PRODUCT_NAMES: Readonly<Record<string, string>> = { workbook: "the workbook", parent_dashboard: "the parent dashboard", marking: "marking", maya: "Maya" };
const SAFETY: Readonly<Record<string, string>> = {
  safety_immediate: "Maya flagged a call: a child may be in danger now. Read it now.",
  safety_concern: "Maya flagged a call: a child may not be safe. Read it today.",
  unsafe_request: "Maya flagged a call: a child asked for harmful content. Read it today.",
};
const AGES: Readonly<Record<string, string>> = { 15: "15 minutes", 60: "1 hour", 360: "6 hours", 1440: "1 day" };

const some = (n: string | number | undefined, one: string, many: string) => (typeof n !== "number" ? `Some ${many}` : n === 1 ? `1 ${one}` : `${n} ${many}`);
const broken = (place: Place, text: string): AlertCopy => ({ level: "broken", place, text: () => text });

const COPY: Record<AlertCode, AlertCopy> = {
  "app.crashed": { level: "broken", place: "crashes", text: (a) => (a.route ? `The site crashed on ${a.route}.` : "The site crashed.") },
  "assessment.invalid_attempt": broken("tests", "A saved placement test could not be read, so the family saw an error."),
  "scan.upload_failed": broken("scans", "A parent’s photo did not upload."),
  "scan.send_failed": broken("scans", "A parent’s photos could not be sent for marking."),
  "scan.check_failed": broken("scans", "The automatic check on a parent’s photo failed."),
  "scan.marking_team_pending": { level: "waiting", place: "scans", text: (a) => `${some(a.pending, "answer needs", "answers need")} our team to mark.` },
  "scan.team_mark_failed": broken("scans", "A mark our team entered may not have saved. Check it and enter it again."),
  "scan.marking_failed": broken("scans", "Marking failed on a parent’s photo."),
  "scan.recovery_failed": broken("scans", "A follow-up step on a parent’s photos failed."),
  "maya.safety_flagged": { level: "broken", place: "maya", text: (a) => SAFETY[a.flag] ?? "Maya flagged a call. Read it today." },
  "maya.failed": broken("maya", "A Maya session hit a technical problem."),
  "maya.recovery_failed": broken("maya", "Maya could not finish or save part of a session."),
  "maya.worker_failed": broken("maya", "Maya’s voice service crashed."),
  "maya.voice_provider_failed": broken("maya", "Maya’s voice connection dropped."),
  "feedback.received": { level: "note", place: "feedback", text: (a) => (PRODUCT_NAMES[a.product] ? `A parent sent feedback about ${PRODUCT_NAMES[a.product]}.` : "A parent sent feedback.") },
  "feedback.failed": broken("feedback", "A parent’s feedback did not save."),
  "dashboard.request_failed": broken("crashes", "Part of the parent dashboard did not load."),
  "workbook.job_failed": { level: "broken", place: "workbooks", text: (a) => `${some(a.count, "workbook job", "workbook jobs")} failed.` },
  "workbook.job_stalled": { level: "broken", place: "workbooks", text: (a) => `${some(a.count, "workbook job", "workbook jobs")} stopped partway.` },
  "workbook.job_waiting": { level: "waiting", place: "workbooks", text: (a) => `${some(a.count, "workbook job has", "workbook jobs have")} waited over 30 minutes to start.` },
  "workbook.start_stalled": {
    level: "broken", place: "workbooks",
    text: (a) => `${some(a.count, "child is", "children are")} still waiting for a first workbook to start. The longest wait is over ${AGES[a.oldestMinutes] ?? "15 minutes"}.`,
  },
  "workbook.start_recovered": { level: "fixed", place: "workbooks", text: () => "Workbook starts are working again." },
  "workbook.v2_book_failed": {
    level: "broken", place: "workbooks",
    text: (a) => (a.step === "level" ? "A child’s next workbook is on hold because they placed at a lower level." : "A child’s next workbook could not be made."),
  },
  "workbook.v2_start_failed": broken("workbooks", "A child finished the test, but their first workbook did not start."),
  "billing.lower_placement_hold": {
    level: "broken", place: "next-steps",
    text: (a) => [LOWER_PLACEMENT_ADVICE[a.reason] ?? LOWER_PLACEMENT_ADVICE.retry, a.cardId ? `Card setup: ${a.cardId}.` : ""].filter(Boolean).join(" "),
  },
  "report_text_missing": broken("tests", "Part of a parent’s report could not be shown."),
  "report_preview_failed": broken("tests", "The workbook preview on a parent’s report failed."),
  "report_plan_failed": broken("tests", "The workbook plan on a parent’s report failed."),
  "report_rushed_retake": { level: "waiting", place: "tests", text: () => "A child rushed through a retake, so the result may not be reliable." },
  "report_start_mismatch": broken("tests", "A parent’s report shows a different starting topic from the one saved."),
};

const isAlert = (code: ProductCode): code is AlertCode => PRODUCT_EVENTS[code].alert;

export function productAlertText(event: ProductEvent, repeats = 0, problemId?: string): string {
  const safe = productEvent(event.code, event.attributes);
  if (!safe || !isAlert(safe.code)) return "";
  const copy = COPY[safe.code], place = PLACES[copy.place];
  const link = copy.place === "maya" && safe.attributes.callId
    ? `<${place.url}/${safe.attributes.callId}|Open the call>`
    : problemId ? `<https://unicalearning.com${PROBLEMS_PATH}?problem=${problemId}|Open the problem>` : `<${place.url}|${place.label}>`;
  const again = repeats > 0 ? `It happened ${repeats === 1 ? "once more" : `${repeats} more times`} since the last message.` : "";
  return [ICON[copy.level], copy.text(safe.attributes), again, link].filter(Boolean).join(" ");
}
