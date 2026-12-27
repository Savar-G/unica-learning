import { timingSafeEqual } from "node:crypto";
import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";

interface Monitor { schedule: string; maxRuntime: number }

export const CRON_MONITORS = {
  reminders: { schedule: "*/15 * * * *", maxRuntime: 2 },
  "next-book-prepare": { schedule: "*/15 * * * *", maxRuntime: 2 },
  "scan-marking": { schedule: "*/15 * * * *", maxRuntime: 4 },
  "scan-cleanup": { schedule: "*/15 * * * *", maxRuntime: 2 },
  "scan-progress": { schedule: "*/15 * * * *", maxRuntime: 2 },
  "workbook-emails": { schedule: "7,22,37,52 * * * *", maxRuntime: 2 },
  keepalive: { schedule: "0 15 * * *", maxRuntime: 2 },
  "problem-summary": { schedule: "0 14 * * *", maxRuntime: 2 },
  "child-deletions": { schedule: "15 15 * * *", maxRuntime: 2 },
} as const satisfies Record<string, Monitor>;
export type CronSlug = keyof typeof CRON_MONITORS;

function cronCall(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? ""), expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function beginCheckIn(monitorSlug: string, monitor: Monitor, failureIssueThreshold: number) {
  const started = Date.now();
  let checkInId: string;
  try {
    checkInId = Sentry.captureCheckIn({ monitorSlug, status: "in_progress" }, {
      schedule: { type: "crontab", value: monitor.schedule },
      timezone: "Etc/UTC",
      checkinMargin: 5,
      maxRuntime: monitor.maxRuntime,
      failureIssueThreshold,
      recoveryThreshold: 1,
    });
  } catch { return () => {}; }
  return (status: "ok" | "error") => {
    try {
      Sentry.captureCheckIn({ checkInId, monitorSlug, status, duration: (Date.now() - started) / 1000 });
      const flush = () => Sentry.flush(2000).catch(() => false);
      try { after(flush); } catch { void flush(); }
    } catch { }
  };
}

export function beginWorkbookAlertCheck() {
  return beginCheckIn("workbook-alert-checks", CRON_MONITORS["next-book-prepare"], 3);
}

export function monitored(slug: CronSlug, handler: (request: Request) => Promise<Response>): (request: Request) => Promise<Response> {
  const monitor = CRON_MONITORS[slug];
  return async (request) => {
    if (!cronCall(request) || new URL(request.url).searchParams.get("dry") === "1") return handler(request);
    const end = beginCheckIn(slug, monitor, 2);
    try {
      const response = await handler(request);
      end(response.status >= 500 ? "error" : "ok");
      return response;
    } catch (e) {
      end("error");
      throw e;
    }
  };
}
