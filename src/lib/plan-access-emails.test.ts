import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { dueWeeklyEmails, type WeeklyState } from "@/lib/maya-weekly-email";
import type { CallNote } from "@/lib/maya-call-note";

const GATE_MODULES = new Set([
  "src/lib/plan-access.ts",
  "src/lib/parent-dashboard-access.ts",
  "src/lib/parent-dashboard-server.ts",
  "src/lib/parent-view-server.ts",
  "src/lib/scan-pages-access.ts",
  "src/lib/scan-photo-server.ts",
  "src/lib/maya-chat-server.ts",
  "src/lib/maya-notice-server.ts",
  "src/lib/parent-problem-explanation-server.ts",
  "src/lib/desk-chat-request.ts",
  "src/lib/plan-control-request.ts",
  "src/components/plan-closed-note.tsx",
]);

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.posix.join("src", spec.slice(2)) : spec.startsWith(".") ? path.posix.join(path.posix.dirname(from), spec) : null;
  if (!base) return null;
  return [`${base}.ts`, `${base}.tsx`, path.posix.join(base, "index.ts"), base].find((c) => existsSync(c) && statSync(c).isFile()) ?? null;
}

function imports(file: string): { to: string; names: string }[] {
  const source = readFileSync(file, "utf8");
  const found: { to: string; names: string }[] = [];
  for (const m of source.matchAll(/(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:([^;'"]*?)\s+from\s+)?["']([^"']+)["']/g)) {
    const to = m[1] ? null : resolve(file, m[3]);
    if (to) found.push({ to, names: (m[2] ?? "").replace(/\s+/g, " ").trim() });
  }
  for (const m of source.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) {
    const to = resolve(file, m[1]);
    if (to) found.push({ to, names: "dynamic" });
  }
  return found;
}

function gateEdges(start: string): string[] {
  const seen = new Set([start]), queue = [start], edges = new Set<string>();
  while (queue.length) {
    const file = queue.shift()!;
    for (const { to, names } of imports(file)) {
      if (GATE_MODULES.has(to)) edges.add(`${file} -> ${to} ${names}`);
      else if (!seen.has(to)) { seen.add(to); queue.push(to); }
    }
  }
  return [...edges];
}

const DELIVERY = new Set(["src/lib/email-delivery.ts", "src/lib/email-resend.ts", "src/lib/workbook-email-server.ts"]);

function sends(file: string, source: string): boolean {
  if (/\bfetch\(\s*["'`]https:\/\/api\.resend\.com/.test(source)) return true;
  for (const m of source.matchAll(/(?:\bfrom\s+|\bimport\s+|\bimport\(\s*)["']([^"']+)["']/g)) {
    const to = resolve(file, m[1]);
    if (to && DELIVERY.has(to)) return true;
  }
  return false;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !/-memory\.ts$/.test(entry.name) ? [file] : [];
  });
}

const senders = sourceFiles("src").filter((file) => !["src/lib/email-delivery.ts", "src/lib/email-resend.ts"].includes(file) && sends(file, readFileSync(file, "utf8")));

const MONTHLY = 'src/lib/monthly-summary-email-store.ts -> src/lib/parent-dashboard-access.ts { dashboardSwitchOpen }';
const ALLOWED: Record<string, string[]> = {
  "src/lib/monthly-summary-email-store.ts": [MONTHLY],
  "src/app/api/reminders/route.ts": [MONTHLY],
  "src/app/api/account/family/delete/code/route.ts": ["src/app/api/account/family/delete/code/route.ts -> src/lib/parent-dashboard-access.ts { planManagementAccess }"],
  "src/app/api/account/children/[id]/delete/code/route.ts": ["src/app/api/account/children/[id]/delete/code/route.ts -> src/lib/parent-dashboard-access.ts { planManagementAccess }"],
};

const PLAN_START_EMAIL = "src/lib/workbook-email-server.ts";
const MARKING_WORDS = [
  "src/lib/scan-marking-access.ts -> src/lib/plan-access.ts { childPlanAccess as sharedChildPlanAccess }",
  "src/lib/scan-marking-access.ts -> src/lib/scan-pages-access.ts { markedFamily }",
];
const reachable = new Map<string, Set<string>>();
function reachedFrom(start: string): Set<string> {
  let found = reachable.get(start);
  if (found) return found;
  found = new Set();
  const seen = new Set([start]), queue = [start];
  while (queue.length) {
    for (const { to } of imports(queue.shift()!)) {
      found.add(to);
      if (!GATE_MODULES.has(to) && !seen.has(to)) { seen.add(to); queue.push(to); }
    }
  }
  reachable.set(start, found);
  return found;
}
const reaches = (start: string, target: string): boolean => reachedFrom(start).has(target);
const allowed = (file: string) => [...(ALLOWED[file] ?? []), ...(file === PLAN_START_EMAIL || reaches(file, PLAN_START_EMAIL) ? MARKING_WORDS : [])].sort();

describe("no email sender reaches the plan gate", () => {
  it("finds a sender by an alias import, a relative import, a type import, a dynamic import and a direct fetch; a mention alone is no send", () => {
    for (const source of [
      'import { sendEmail } from "@/lib/email-delivery";',
      'import { sendEmail } from "./email-delivery";',
      'import { sendEmail } from "../lib/email-delivery";',
      'import type { MailTransport } from "./email-delivery";',
      'const { resendTransport } = await import("./email-resend");',
      'import { sendPlanStartEmail } from "./workbook-email-server";',
      'await fetch("https://api.resend.com/emails", { method: "POST" });',
    ]) expect(sends("src/lib/any.ts", source), source).toBe(true);
    for (const source of ['// The Resend address is https://api.resend.com/emails.', 'import { x } from "./email-copies";']) expect(sends("src/lib/any.ts", source), source).toBe(false);
  });

  it("finds the senders of the /api/reminders run, the start, the sweep and the parent's presses", () => {
    for (const file of ["src/app/api/reminders/route.ts", "src/lib/reminder-store.ts", "src/lib/maya-weekly-email.ts", "src/lib/maya-weekly-email-store.ts", "src/lib/monthly-summary-email-store.ts", "src/lib/workbook-scan-reminder-send.ts", "src/lib/workbook-scan-maintenance-server.ts", "src/lib/card-sweep-server.ts", "src/lib/workbook-email-server.ts", "src/lib/scan-link.ts", "src/lib/report-job.ts", "src/app/api/admin/cards/[id]/start/route.ts"]) expect(senders).toContain(file);
  });

  it("writes every path with forward slashes, on every system, so the path literals here match on Windows", () => {
    const all = sourceFiles("src");
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter((f) => f.includes("\\"))).toEqual([]);
    expect(senders.flatMap((f) => imports(f).map((i) => i.to)).filter((f) => f.includes("\\"))).toEqual([]);
    expect(readFileSync("src/lib/plan-access-emails.test.ts", "utf8")).not.toMatch(/path\.(join|dirname)\(/);
  });

  it.each(senders)("%s", (file) => {
    expect(gateEdges(file).sort()).toEqual(allowed(file));
  });

  it("the plan start email takes only markingAccess from the marking rule, and no other module of the sender graph takes it", () => {
    const users = sourceFiles("src").filter((file) => imports(file).some((i) => i.to === "src/lib/scan-marking-access.ts") && senders.some((s) => s === file || reaches(s, file)));
    expect(users).toEqual([PLAN_START_EMAIL]);
    expect(imports(PLAN_START_EMAIL).filter((i) => i.to === "src/lib/scan-marking-access.ts").map((i) => i.names)).toEqual(["{ markingAccess }"]);
  });

  it("the monthly summary's exception names only the switch, which reads no plan", () => {
    const edges = imports("src/lib/monthly-summary-email-store.ts").filter((i) => i.to === "src/lib/parent-dashboard-access.ts");
    expect(edges.map((e) => e.names)).toEqual(["{ dashboardSwitchOpen }"]);
    const source = readFileSync("src/lib/parent-dashboard-access.ts", "utf8");
    const start = source.indexOf("export async function dashboardSwitchOpen");
    const end = source.indexOf("export async function parentDashboardAccess");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const body = source.slice(start, end);
    expect(body).toContain("markedFamily(parent, db, signal)");
    expect(body).not.toMatch(/familyPlanAccess|childPlanAccess|familyHasPlanHistory|parentDashboardAccess/);
  });

  it("the walk finds a gate when one is there: a gate read through another module, and the scan link's route", () => {
    expect(gateEdges("src/lib/plan-control-request.ts").join("\n")).toContain("src/lib/parent-dashboard-access.ts { planManagementAccess }");
    expect(gateEdges("src/app/api/account/scan-link/route.ts")).toEqual(["src/app/api/account/scan-link/route.ts -> src/lib/scan-photo-server.ts { scanJson, scanSession }"]);
    expect(gateEdges("src/lib/scan-link.ts")).toEqual([]);
    expect(gateEdges("src/app/(product)/account/(dashboard)/settings/page.tsx").length).toBeGreaterThan(0);
  });
});

describe("the weekly recap", () => {
  const parent = { id: "p1", name: "Sample", email: "parent@family.ca", timeZone: "America/Vancouver", postal: null };
  const child = { id: "c1", parentId: "p1", firstName: "Leo" };
  const endedAt = "2026-11-09T00:00:00Z", monday = Date.parse("2026-11-09T16:00:00Z");
  const note = { callId: "call-1", parentId: "p1", childId: "c1", noteVersion: 1, callEndedAt: endedAt, createdAt: endedAt,
    facts: { question: { source: "workbook", page: 23, number: 4, text: null }, finished: "with_help", reason: "solved", help: "hint", stuckOn: "adding the tens", safety: null },
    sentences: ["{child} worked on page 23, question 4."], warm: null, writer: "code", model: null, promptVersion: null, transcript: [] } as unknown as CallNote;
  const finished = { callId: "call-1", parentId: "p1", childId: "c1", endedAt, notePending: false, kind: "chat" };
  const state: WeeklyState = { parents: [parent], children: [child], notes: [note], calls: [finished], log: [] };

  it("is due for a finished call, whatever the plan: the rule reads no plan", () => {
    expect(dueWeeklyEmails(state, monday).map((d) => d.parentId)).toEqual(["p1"]);
    expect(Object.keys(state).sort()).toEqual(["calls", "children", "log", "notes", "parents"]);
  });
  it("is not due with no finished call: an open plan alone makes nothing due", () => {
    expect(dueWeeklyEmails({ ...state, notes: [], calls: [] }, monday)).toEqual([]);
  });
  it("its store reaches no gate", () => {
    expect(gateEdges("src/lib/maya-weekly-email-store.ts")).toEqual([]);
  });
});
