import { SITE_URL } from "@/lib/metadata";
import { TEST_MARK } from "@/lib/product-monitoring-delivery";

export interface CustomerAlertRow {
  key: string;
  kind: string;
  parent_id: string | null;
  parent_name: string | null;
  child_name: string | null;
  test: boolean;
  detail: unknown;
}

interface Facts {
  parent: string | null;
  child: string | null;
  grade: string;
  book: string;
  num: (key: string) => number;
  text: (key: string) => string;
  is: (key: string) => boolean;
}
interface Message { icon: string; text: string; link: string; path: string }

const NAME_LIMIT = 30;

export function alertName(value: string | null): string | null {
  const name = (value ?? "").normalize("NFC").replace(/[^\p{L}\p{M}'’-]/gu, "").slice(0, NAME_LIMIT);
  return /\p{L}/u.test(name) ? name : null;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const possessive = (name: string) => `${name}'s`;
const kid = (f: Facts) => f.child ?? (f.parent ? `${possessive(f.parent)} child` : "A child");
const kids = (f: Facts) => possessive(kid(f));
const adult = (f: Facts) => f.parent ?? "A parent";
const forKid = (f: Facts) => f.child ? ` for ${f.child}` : "";
const tester = (f: Facts) => f.child || f.parent ? kid(f) : "Someone";
const FEEDBACK_ABOUT: Record<string, string> = {
  workbook: " about the workbook", parent_dashboard: " about their account page", marking: " about marking", maya: " about Maya",
};

const familyLink = { link: "Open the family", path: "" };
const bookJob = (icon: string, text: (f: Facts) => string) => (f: Facts): Message => ({ icon, text: text(f), link: "Open workbooks", path: "/admin/workbooks" });
const family = (icon: string, text: (f: Facts) => string) => (f: Facts): Message => ({ icon, text: text(f), ...familyLink });

function mayaText(f: Facts): string {
  const voice = f.text("mode") === "voice", minutes = Math.round(f.num("seconds") / 60);
  const length = !voice ? `sent Maya ${count(f.num("turns"), "message")}`
    : minutes >= 1 ? `talked with Maya for ${count(minutes, "minute")}` : "talked with Maya for less than a minute";
  return `${kid(f)} ${length}${f.is("solved") ? " and solved the question" : ""}.`;
}

function scanMessage(f: Facts): Message {
  const late = f.num("late"), waiting = f.num("waiting"), blank = f.num("blank"), pages = f.num("pages");
  const status = [
    late ? `Marking is not finished for ${count(late, "page")} after 15 minutes. Please check.` : "",
    waiting ? `${count(waiting, "answer needs", "answers need")} someone on our team to mark ${waiting === 1 ? "it" : "them"}.` : "",
    blank ? `${count(blank, "page was", "pages were")} not filled in completely.` : "",
  ].filter(Boolean).join(" ");
  return { icon: late || waiting ? "⚠️" : "📷", text: `${kids(f)} family scanned ${count(pages, "page")} of ${f.book}. ${status || "Marking is done."}`,
    link: "See the scans", path: "/admin/scans" };
}

const MESSAGES = {
  account: family("🎉", (f) => `${adult(f)} created an account${forKid(f)}${f.grade}.`),
  child_added: family("👋", (f) => `${adult(f)} added ${f.child ? `a child, ${f.child}` : "a child"}${f.grade}.`),
  waitlist: family("📋", (f) => `${adult(f)} joined the workbook waitlist${forKid(f)}.`),
  test_waitlist: (f) => ({ icon: "📋", text: `Someone asked us to tell them when the free assessment opens for Grade ${f.num("grade")}.`, link: "Open assessments", path: "/admin/assessment" }),
  test_started: family("📝", (f) => `${tester(f)} started the free assessment${f.grade}.`),
  test_finished: family("✅", (f) => `${tester(f)} finished the free assessment${f.grade}.`),
  test_stopped: family("⏸️", (f) => `${tester(f)} stopped partway through the free assessment${f.grade}. No new answers for 2 hours.`),
  report_opened: family("👀", (f) => `${adult(f)} opened ${f.child ? `${possessive(f.child)}` : "their child's"} assessment report for the first time.`),
  report_failed: family("⚠️", (f) => `We could not make ${kids(f)} assessment report. The family is still waiting for it.`),
  call_booked: family("📞", (f) => `${adult(f)} booked a call about ${f.child ? possessive(f.child) : "their child's"} results.`),
  card_saved: (f) => ({ icon: "💳", text: `${adult(f)} saved a payment card${forKid(f)}. Next, someone on our team starts the plan once Workbook 1 arrives.`, link: "Open next steps", path: "/admin/next-steps" }),
  card_problem: (f) => ({ icon: "⚠️", text: `${adult(f)} saved a payment card${forKid(f)}, but the plan was no longer on offer. Please contact them.`, link: "Open card problems", path: "/admin/card-alerts" }),
  plan_started: family("🚀", (f) => `${kids(f)} plan started.`),
  plan_restarted: family("🚀", (f) => `${kids(f)} plan started again.`),
  plan_unclear: (f) => ({ icon: "⚠️", text: `We started ${kids(f)} plan 24 hours ago, but Stripe has not confirmed it. Please check Stripe.`, link: "Open next steps", path: "/admin/next-steps" }),
  plan_paying: family("💰", (f) => `${kids(f)} plan is now a paid plan.`),
  plan_paused: family("⏸️", (f) => `${adult(f)} paused ${f.child ? possessive(f.child) : "their child's"} plan for ${count(f.num("weeks"), "week")}.`),
  plan_canceled: family("👋", (f) => `${adult(f)} canceled ${f.child ? possessive(f.child) : "their child's"} plan.`),
  plan_ended: family("🏁", (f) => `${kids(f)} plan has ended.`),
  payment_failed: family("⚠️", (f) => `A payment for ${kids(f)} plan did not go through.`),
  scan: scanMessage,
  scan_help: (f) => ({ icon: "⚠️", text: `${adult(f)} asked us to check a page photo${forKid(f)} that our system could not match to the workbook.`, link: "Open the photo list", path: "/admin/scans/manual-review" }),
  delivered: family("📦", (f) => `${kids(f)} ${f.book} was delivered.`),
  quiet: family("💤", (f) => `${kids(f)} ${f.book} arrived at least 4 days ago, and no pages have been scanned yet.`),
  workbook_failed: bookJob("⚠️", (f) => `Making pages for ${kids(f)} workbook failed. Please check it.`),
  workbook_stalled: bookJob("⚠️", (f) => `Making pages for ${kids(f)} workbook stopped partway. Please check it.`),
  workbook_waiting: bookJob("⚠️", (f) => `${kids(f)} workbook has waited 30 minutes, and work on it has not started. Please check it.`),
  maya: (f) => ({ icon: "💬", text: mayaText(f), link: "Read it", path: `/admin/maya/${f.text("id")}` }),
  maya_failed: (f) => ({ icon: "⚠️", text: `${kids(f)} ${f.text("mode") === "voice" ? "call" : "chat"} with Maya ended because of a technical problem.`, link: "See what happened", path: `/admin/maya/${f.text("id")}` }),
  maya_flag: (f) => ({ icon: "🚨", text: f.text("level") === "unsafe_request"
    ? `${kid(f)} asked Maya for something inappropriate. Please read it today.`
    : f.text("level") === "safety_immediate" ? `${kid(f)} may be in danger now, based on something said to Maya. Please read it right away.`
      : `${kid(f)} may not be safe, based on something said to Maya. Please read it today.`, link: "Read it now", path: `/admin/maya/${f.text("id")}` }),
  feedback: (f) => ({ icon: "💡", text: `${adult(f)} sent us feedback${FEEDBACK_ABOUT[f.text("product")] ?? ""}.`, link: "Read the feedback", path: "/admin/feedback" }),
} satisfies Record<string, (f: Facts) => Message>;

export const CUSTOMER_ALERT_KINDS = Object.keys(MESSAGES);
const messageOf = (kind: string): ((f: Facts) => Message) | null => Object.hasOwn(MESSAGES, kind) ? MESSAGES[kind as keyof typeof MESSAGES] : null;

export function customerAlertText(row: CustomerAlertRow): string | null {
  const make = messageOf(row.kind);
  if (!make) return null;
  const detail = new Map(Object.entries(row.detail && typeof row.detail === "object" ? row.detail : {}));
  const num = (key: string) => { const v = detail.get(key); return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0; };
  const text = (key: string) => { const v = detail.get(key); return typeof v === "string" && /^[a-z0-9_-]{1,40}$/i.test(v) ? v : ""; };
  const message = make({
    parent: alertName(row.parent_name), child: alertName(row.child_name), num, text, is: (key) => detail.get(key) === true,
    grade: typeof detail.get("grade") === "number" ? num("grade") ? ` (Grade ${num("grade")})` : " (Kindergarten)" : "",
    book: num("book") ? `Workbook ${num("book")}` : "their workbook",
  });
  const path = message.path || (row.parent_id ? `/admin/parents/${row.parent_id}` : "/admin/assessment");
  const link = message.path || row.parent_id ? message.link : "Open assessments";
  return `${row.test ? TEST_MARK : ""}${message.icon} ${message.text} <${SITE_URL}${path}|${link}>`;
}
