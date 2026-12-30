import { PACIFIC_ZONE as ZONE } from "@/lib/canada-postal-zones";
import type { ProductCode, ProductEvent } from "@/lib/product-monitoring";

export const PROBLEMS_PATH = "/admin/health";
export const PROBLEM_SOURCES = ["app", "crash", "team"] as const;
export const PROBLEM_STATUSES = ["new", "fixing", "fixed"] as const;
export const PROBLEM_AREAS = ["photos", "workbooks", "tests", "maya", "dashboard", "payments", "feedback", "admin", "website"] as const;
export const PROBLEM_ACTIONS = ["take", "release", "fixed", "reopen"] as const;
export type ProblemSource = (typeof PROBLEM_SOURCES)[number];
export type ProblemStatus = (typeof PROBLEM_STATUSES)[number];
export type ProblemArea = (typeof PROBLEM_AREAS)[number];
export type ProblemAction = (typeof PROBLEM_ACTIONS)[number];

export const AREA_TEXT: Record<ProblemArea, string> = {
  photos: "Photos and marking", workbooks: "Workbooks", tests: "Test and report", maya: "Maya", dashboard: "Parent dashboard",
  payments: "Payments", feedback: "Parent feedback", admin: "Admin", website: "Website",
};
export const AREA_LINK: Partial<Record<ProblemArea, { href: string; label: string }>> = {
  photos: { href: "/admin/scans", label: "Open marking" },
  workbooks: { href: "/admin/workbooks", label: "Open workbooks" },
  tests: { href: "/admin/assessment", label: "Open tests" },
  maya: { href: "/admin/maya", label: "Open Maya calls" },
  payments: { href: "/admin/next-steps", label: "Open plans" },
  feedback: { href: "/admin/feedback", label: "Open feedback" },
};
export const STATUS_WORDS: Record<ProblemStatus, string> = { new: "New", fixing: "Being fixed", fixed: "Fixed" };

type Kind = readonly [area: ProblemArea, title: string, what: string];

const KINDS: Partial<Record<ProductCode, Kind>> = {
  "assessment.invalid_attempt": ["tests", "A saved placement test cannot be read", "The site could not read a saved placement test, so the family saw an error instead of their test."],
  "scan.upload_failed": ["photos", "Photo uploads are failing", "A parent’s photo did not upload."],
  "scan.send_failed": ["photos", "Photos cannot be sent for marking", "A parent’s photos uploaded, but could not be sent for marking."],
  "scan.check_failed": ["photos", "Photo checks are failing", "The automatic check could not finish on a parent’s photo, so that photo is not marked yet."],
  "scan.review_failed": ["photos", "A photo review failed", "Check the manual review queue for a photo that could not be requested, matched or dismissed."],
  "scan.team_mark_failed": ["photos", "Our team’s marks may not be saving", "A mark our team entered may not have saved. Check it and enter it again."],
  "scan.marking_failed": ["photos", "Marking is failing on sent photos", "Marking stopped before it finished on a parent’s photo."],
  "scan.recovery_failed": ["photos", "Follow-up work on sent photos is failing", "A step that runs after photos are sent did not finish."],
  "maya.failed": ["maya", "Maya sessions are hitting technical problems", "A session with Maya hit a technical problem."],
  "maya.recovery_failed": ["maya", "Maya is not saving everything after a session", "Maya could not finish or save part of a session."],
  "maya.worker_failed": ["maya", "Maya’s voice service is crashing", "The service that runs voice calls crashed."],
  "maya.voice_provider_failed": ["maya", "Maya’s voice connection is dropping", "The voice connection dropped during a call."],
  "feedback.failed": ["feedback", "Parent feedback is not saving", "A parent sent feedback, but it did not save."],
  "dashboard.request_failed": ["dashboard", "Part of the parent dashboard is not loading", "A parent opened their dashboard and part of it did not load."],
  "workbook.job_failed": ["workbooks", "Workbook jobs are failing", "A job that makes or prepares a workbook failed."],
  "workbook.job_stalled": ["workbooks", "Workbook jobs are stopping partway", "A job that makes or prepares a workbook stopped before it finished."],
  "workbook.job_waiting": ["workbooks", "Workbook jobs are not starting", "A workbook job waited more than 30 minutes to start."],
  "workbook.start_stalled": ["workbooks", "First workbooks are not starting", "A child finished the test and is still waiting for a first workbook to start."],
  "workbook.v2_book_failed": ["workbooks", "Next workbooks cannot be made", "A child is due a next workbook, and it could not be made."],
  "workbook.v2_start_failed": ["workbooks", "First workbooks are not starting after the test", "A child finished the test, but their first workbook did not start."],
  "billing.lower_placement_hold": ["payments", "A plan needs checking in Stripe", "A child placed below Level 3 has a card or plan to check. The Slack message says which card setup."],
  "report_text_missing": ["tests", "Part of a report is missing", "A parent opened their report and part of it could not be shown."],
  "report_preview_failed": ["tests", "The workbook preview on reports is failing", "A parent opened their report and the workbook preview did not load."],
  "report_plan_failed": ["tests", "The workbook plan on reports is failing", "A parent opened their report and the workbook plan did not load."],
  "report_start_mismatch": ["tests", "A report shows the wrong starting topic", "A parent’s report shows a different starting topic from the one saved."],
};

const ROUTE_AREAS: readonly (readonly [RegExp, ProblemArea])[] = [
  [/^\/(?:api\/)?admin\b/, "admin"],
  [/stripe|checkout|billing|\/cards?\b/, "payments"],
  [/maya|desk/, "maya"],
  [/scan|marking/, "photos"],
  [/workbook|next-book|first-pages/, "workbooks"],
  [/report|assessment|placement/, "tests"],
  [/^\/(?:api\/)?account\b/, "dashboard"],
];

export interface FoundProblem { fingerprint: string; source: "app" | "crash"; area: ProblemArea; title: string; what: string; count: number }

export function problemFor({ code, attributes }: ProductEvent): FoundProblem | null {
  if (code === "app.crashed") {
    const route = typeof attributes.route === "string" ? attributes.route : "";
    return {
      fingerprint: `${code} ${route}`.trim(), source: "crash", count: 1,
      area: ROUTE_AREAS.find(([pattern]) => pattern.test(route))?.[1] ?? "website",
      title: route ? `The site crashes on ${route}`.slice(0, 160) : "The site is crashing",
      what: "Somebody opened this part of the site and it crashed instead of loading.",
    };
  }
  const kind = KINDS[code];
  if (!kind) return null;
  const [area, title, what] = kind;
  return { fingerprint: code, source: "app", area, title, what, count: typeof attributes.count === "number" ? Math.max(1, attributes.count) : 1 };
}

export interface Problem {
  id: string;
  source: ProblemSource;
  area: ProblemArea;
  title: string;
  what: string | null;
  status: ProblemStatus;
  mine: boolean;
  owner: string | null;
  reporter: string | null;
  seen: number;
  firstSeen: string;
  lastSeen: string;
  fixedAt: string | null;
  cameBack: boolean;
  affects: string | null;
  cause: string | null;
  fix: string | null;
  fixUrl: string | null;
}

const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: ZONE });

export function shortTime(iso: string, now: Date): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" });
  if (day(at) === day(now)) return `today at ${time}`;
  if (day(at) === day(new Date(now.getTime() - 86_400_000))) return `yesterday at ${time}`;
  return at.toLocaleDateString("en-US", { timeZone: ZONE, month: "short", day: "numeric" });
}

export function problemLine(p: Problem, now: Date): string {
  if (p.status === "fixed" && p.fixedAt) return `Fixed ${shortTime(p.fixedAt, now)}`;
  if (p.source === "team") return `Reported ${p.reporter ? `by ${p.reporter} ` : ""}${shortTime(p.firstSeen, now)}`;
  return p.seen === 1 ? `Once, ${shortTime(p.lastSeen, now)}` : `${p.seen.toLocaleString("en-US")} times, last ${shortTime(p.lastSeen, now)}`;
}

export function openLine(problems: readonly Pick<Problem, "status">[]): string {
  const open = problems.filter((p) => p.status !== "fixed").length, fresh = problems.filter((p) => p.status === "new").length;
  if (open === 0) return "Nothing is broken right now.";
  return `${open} open ${open === 1 ? "problem" : "problems"}${fresh ? `, ${fresh} new` : ""}`;
}

export function linearLink(p: Problem): string {
  const parts = [p.what, p.affects && `Who it affects: ${p.affects}`, p.cause && `Likely cause: ${p.cause}`, p.fix && `Suggested fix: ${p.fix}`,
    p.fixUrl, `https://unicalearning.com${PROBLEMS_PATH}?problem=${p.id}`];
  return `https://linear.app/team/UNI/new?${new URLSearchParams({ title: p.title, description: parts.filter(Boolean).join("\n\n") })}`;
}

export interface MorningProblem { title: string; status: ProblemStatus; seen: number; source: ProblemSource; owner: string | null; firstSeen: string; fixReady?: boolean }

const SHOWN = 6;
export const slackText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replace(/\s+/g, " ").trim();

export function morningText(open: readonly MorningProblem[], now: Date): string | null {
  if (open.length === 0) return null;
  const fresh = open.filter((p) => p.status === "new").length;
  const lines = open.slice(0, SHOWN).map((p) => {
    const days = Math.floor((now.getTime() - Date.parse(p.firstSeen)) / 86_400_000);
    const facts = [p.fixReady ? "a fix is ready for you to review" : p.status === "new" ? "nobody has taken it" : `${p.owner ? slackText(p.owner) : "Somebody"} is on it`,
      p.source !== "team" && p.seen > 1 ? `${p.seen.toLocaleString("en-US")} times` : "", days >= 1 ? `open ${days} ${days === 1 ? "day" : "days"}` : ""];
    return `• ${slackText(p.title)} (${facts.filter(Boolean).join(", ")})`;
  });
  if (open.length > SHOWN) lines.push(`• and ${open.length - SHOWN} more`);
  const head = `:clipboard: ${open.length} ${open.length === 1 ? "thing" : "things"} to fix${fresh ? `, ${fresh} new` : ""}. <https://unicalearning.com${PROBLEMS_PATH}|Open the list>`;
  return [head, ...lines].join("\n");
}
