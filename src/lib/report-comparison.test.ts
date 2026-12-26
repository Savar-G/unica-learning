import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { comparisonFor, type ComparisonTest, type Placement } from "@/lib/assessment";
import { knowsUpTo, takeTest } from "@/lib/assessment/scripted-child";
import { loadReportComparison } from "@/lib/comparison-store";
import type { Database } from "@/lib/database";

vi.mock("server-only", () => ({}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const placement = takeTest({ grade: 4, province: "BC" }, 101, knowsUpTo(4)).placement;
const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
function test(n: number, changes: Partial<Placement> = {}) {
  return {
    id: id(n), childId: id(100000 + n), email: "parent@family.ca", status: "completed",
    completedAt: "2026-01-01T12:00:00.123Z", placement: { ...placement, ...changes },
  } satisfies ComparisonTest;
}
const subject = test(1);
function payload(cutoff: string, tests = [subject, test(2)], latestId = subject.id) {
  return {
    cutoffMs: Date.parse(cutoff), subjectChildId: subject.childId, latestId, count: tests.length,
    tests: tests.map(({ id, childId, status, completedAt, email, placement: { grade, workingLevel, levels, flags } }) =>
      ({ id, childId, status, completedMs: Date.parse(completedAt), email, grade, workingLevel, levels, flags })),
  };
}

function fixture(reply: (cutoff: string) => Response, brokenPage = false) {
  const pages: URL[] = [];
  const rpc: { p_assessment: string; p_cutoff: string }[] = [];
  const signals: (AbortSignal | null | undefined)[] = [];
  const db = createClient<Database>("https://fixture.invalid", "synthetic", { auth: { persistSession: false }, global: {
    fetch: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/rest/v1/rpc/report_comparison_v1") {
        const args = JSON.parse(String(init?.body));
        rpc.push(args);
        return reply(args.p_cutoff);
      }
      pages.push(url);
      signals.push(init?.signal);
      const row = { id: subject.id, child_id: subject.childId, status: "completed", completed_at: subject.completedAt, placement, parent: { email: subject.email } };
      return Response.json(url.searchParams.has("id") ? [] : [row], { headers: { "content-range": brokenPage ? "0-0/2" : "0-0/1" } });
    },
  } });
  return { db, pages, rpc, signals };
}

describe("V1 report comparison", () => {
  it.each([99, 100, 399, 400, 1001])("keeps the full comparison policy with %i eligible children", async (n) => {
    vi.stubEnv("ASSESSMENT_COMPARISON_EXCLUDED_EMAILS", " OTHER@family.ca ");
    const peers = [
      subject, ...Array.from({ length: n - 2 }, (_, i) => test(i + 2, { workingLevel: i % 2 ? 2 : 5 })),
      test(n, { flags: [{ kind: "too-fast", questionIds: ["q"], right: 0 }] }),
      test(n + 1, { flags: [{ kind: "helped", answer: "yes" }] }),
      test(n + 2, { workingLevel: null }),
      { ...test(n + 3), email: "other@FAMILY.ca " }, { ...test(n + 4), email: "test@sub.example.com" },
    ];
    const full = [...peers, test(n + 5, { grade: 5 }), { ...test(n + 6), childId: peers[n].childId, completedAt: "2025-12-31T00:00:00Z" }];
    const { db, pages, rpc } = fixture((cutoff) => Response.json(payload(cutoff, peers)));
    const result = comparisonFor(await loadReportComparison(db, subject.id));
    expect(result).toEqual(comparisonFor({ assessmentId: subject.id, tests: full, excludedEmails: ["other@family.ca"] }));
    expect(result.n).toBe(n);
    expect(rpc.map((call) => call.p_assessment)).toEqual([subject.id]);
    expect(pages).toHaveLength(0);
  });

  it.each([4, 5] as const)("retains the subject and its higher-ID retake in grade %i at the same millisecond", async (grade) => {
    const latest = { ...test(402, { grade }), childId: subject.childId };
    const tests = [subject, ...Array.from({ length: 400 }, (_, i) => test(i + 2)), latest];
    const { db, pages } = fixture((cutoff) => Response.json(payload(cutoff, tests, latest.id)));
    expect(comparisonFor(await loadReportComparison(db, subject.id))).toEqual({ stage: "scale", n: grade === 4 ? 401 : 400 });
    expect(pages).toHaveLength(0);
  });

  it.each(["missing RPC", "forbidden", "network", "unavailable", "truncated", "no subject", "stale", "partial", "wrong child", "missing latest",
    "older latest", "duplicate", "wrong grade", "null grade", "invalid level", "invalid flag", "future", "expired", "invalid id", "missing parent"])(
    "uses the same cutoff and checked pages after %s", async (failure) => {
      const { db, rpc, pages } = fixture((cutoff) => {
        const data = payload(cutoff);
        const [first, peer] = data.tests;
        switch (failure) {
          case "missing RPC": return Response.json({ code: "PGRST202" }, { status: 404 });
          case "forbidden": return Response.json({}, { status: 403 });
          case "network": throw new Error("connection closed");
          case "unavailable": return Response.json({}, { status: 503 });
          case "truncated": return new Response('{"tests":[');
          case "no subject": first.id = id(0); break;
          case "stale": data.cutoffMs--; break;
          case "partial": data.tests.pop(); break;
          case "wrong child": data.subjectChildId = peer.childId; break;
          case "missing latest": data.latestId = id(3); break;
          case "older latest": data.latestId = peer.id; peer.childId = first.childId; peer.completedMs--; break;
          case "duplicate": peer.id = first.id; break;
          case "wrong grade": peer.grade = 5; break;
          case "null grade": Object.assign(peer, { grade: null }); break;
          case "invalid level": peer.levels = [{ level: 4, total: 1, correct: 2 }]; break;
          case "invalid flag": Object.assign(peer, { flags: [{ kind: "too-fast" }] }); break;
          case "future": peer.completedMs = data.cutoffMs + 1; break;
          case "expired": peer.status = "expired"; break;
          case "invalid id": peer.id = "invalid"; break;
          case "missing parent": Object.assign(peer, { email: null }); break;
        }
        return Response.json(data);
      });
      expect((await loadReportComparison(db, subject.id)).tests).toEqual([subject]);
      expect(rpc).toHaveLength(1);
      expect(pages.map((page) => page.searchParams.get("completed_at"))).toEqual(Array(2).fill("lte." + rpc[0].p_cutoff));
    },
  );

  it("reserves time for fallback and reuses the original deadline when the RPC times out", async () => {
    const budget = new AbortController();
    const attempt = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(budget.signal).mockReturnValueOnce(attempt.signal);
    const { db, signals } = fixture((cutoff) => {
      attempt.abort();
      return Response.json(payload(cutoff));
    });
    expect((await loadReportComparison(db, subject.id)).tests).toEqual([subject]);
    expect(timeout.mock.calls).toEqual([[20_000], [2_500]]);
    expect(signals).toEqual([budget.signal, budget.signal]);
  });

  it("propagates a failed exact count even when the client cannot start an RPC", async () => {
    const { db } = fixture(() => Response.json(null), true);
    db.rpc = () => { throw new Error("RPC unavailable"); };
    await expect(loadReportComparison(db, subject.id)).rejects.toThrow("completed set changed during read");
  });
});
