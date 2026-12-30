import { alertName, customerAlertText, type CustomerAlertRow } from "@/lib/customer-alerts";
import { SITE_URL } from "@/lib/metadata";
import { TEST_MARK } from "@/lib/product-monitoring-delivery";
import { isUuid } from "@/lib/uuid";

const pages = (n: number) => n === 1 ? "1 page" : `${n} pages`;
const photos = (n: number) => n === 1 ? "1 photo" : `${n} photos`;
const attempts = (n: number) => n === 1 ? "1 attempt" : `${n} attempts`;
const was = (n: number) => n === 1 ? "was" : "were";
const stages: Record<string, (n: number) => string> = {
  uploaded: n => `${photos(n)} uploaded, awaiting save`,
  saved: n => `${pages(n)} saved, awaiting submission`,
  review_ready: n => `${pages(n)} saved for team review, waiting for the family to tap Send`,
  submitted: n => `${pages(n)} sent for marking`,
  requested: n => `The family asked us to check ${photos(n)}`,
  placed: n => `The team matched ${photos(n)} to the workbook`,
  dismissed: n => `The team dismissed ${photos(n)}`,
  manual: n => `The team saved ${n} ${n === 1 ? "mark" : "marks"}`,
  deferred: n => `Marking paused for ${pages(n)} pending a retry`,
  complete: n => `Marking complete for ${pages(n)}`,
  unfinished: n => `${pages(n)} looked unfinished and ${was(n)} left unmarked`,
  team: n => `The team needs to check ${pages(n)}`,
  alignment: n => `The scanner could not line up the page on ${attempts(n)}`,
  unmatched: n => `The scanner could not match ${photos(n)} to a workbook page`,
  duplicate: n => `${photos(n)} matched a page already scanned`,
  size: n => `${photos(n)} failed the file size check`,
  quality: n => `${photos(n)} failed the image quality check`,
  refused: n => `${photos(n)} could not be accepted`,
  busy: () => "Uploads were busy. Check whether the family got through",
  frequency: () => "The family hit the ten-minute upload limit",
  daily: () => "The family hit the daily upload limit",
  quota: () => "The family ran out of space for photos",
  admission: () => "An upload could not start",
  send_closed: () => "A submission was blocked. Check the family's marking access",
  send_refused: () => "Some photos could not be submitted. Check which pages still need a retake",
  interrupted: n => `${n} ${n === 1 ? "upload" : "uploads"} did not finish after 15 minutes`,
  unsent: n => `${pages(n)} still had not been sent for marking after 15 minutes`,
  no_job: n => `No marking job started for ${pages(n)} after 15 minutes`,
  late: n => `Marking still had not finished for ${pages(n)} after 15 minutes`,
  failed: n => `Automatic marking ran out of retries for ${pages(n)}`,
  blocked: n => `Marking is blocked for ${pages(n)}. Check the marking settings and budget`,
};

interface Notification {
  keys: string[];
  text: string;
  product: boolean;
}

interface Batch {
  row: CustomerAlertRow;
  child: string;
  book: number;
  counts: Map<string, number>;
  waiting: number;
  review: boolean;
  keys: string[];
}

function scanNotification({ row, child, book, counts, waiting, review, keys }: Batch): Notification {
  const product = row.kind === "scan_problem";
  const name = alertName(row.child_name);
  const subject = name ? `${name}'s ${book ? `Workbook ${book}` : "workbook"}` : book ? `Workbook ${book}` : "Workbook scans";
  const lines = Object.entries(stages).flatMap(([key, describe]) => {
    const n = counts.get(key);
    return n ? [`${describe(n)}.`] : [];
  });
  if (waiting) lines.push(`${waiting} ${waiting === 1 ? "answer needs" : "answers need"} a team mark.`);
  const marking = ["team", "failed", "blocked", "no_job", "late"].some(key => counts.has(key));
  const link = review ? "scans/manual-review|Check the photos" : marking ? `scans?child=${child}|Open marking`
    : `customer-activity?child=${child}|See activity`;
  const icon = product || review || marking ? "⚠️" : counts.has("complete") ? "✅" : "📷";
  return { keys, product, text: `${row.test ? TEST_MARK : ""}${icon} ${subject}. ${lines.join(" ")} <${SITE_URL}/admin/${link}>` };
}

export function customerNotifications(rows: CustomerAlertRow[]) {
  const batches = new Map<string, Batch>(), messages: Notification[] = [];
  let unknown = 0;
  for (const row of rows) {
    if (row.kind !== "scan_problem" && row.kind !== "scan_activity") {
      const text = customerAlertText(row);
      if (text) messages.push({ keys: [row.key], text, product: false });
      else unknown++;
      continue;
    }
    const detail = row.detail;
    if (!detail || typeof detail !== "object" || !("child" in detail) || !isUuid(detail.child)
      || !("stage" in detail) || typeof detail.stage !== "string" || !Object.hasOwn(stages, detail.stage)) {
      unknown++;
      continue;
    }
    const child = detail.child;
    const book = "book" in detail && typeof detail.book === "number" && Number.isSafeInteger(detail.book) && detail.book > 0 ? detail.book : 0;
    const key = [row.kind, row.parent_id, child, book, row.test].join(":");
    let batch = batches.get(key);
    if (!batch) {
      batch = { row, child, book, counts: new Map(), waiting: 0, review: false, keys: [] };
      batches.set(key, batch);
    }
    batch.keys.push(row.key);
    if (detail.stage === "requested" && !("resolved" in detail && detail.resolved === true)) batch.review = true;
    batch.counts.set(detail.stage, (batch.counts.get(detail.stage) ?? 0) + 1);
    if ("waiting" in detail && typeof detail.waiting === "number" && Number.isSafeInteger(detail.waiting) && detail.waiting > 0) batch.waiting += detail.waiting;
  }
  for (const batch of batches.values()) messages.push(scanNotification(batch));
  return { messages, unknown };
}
