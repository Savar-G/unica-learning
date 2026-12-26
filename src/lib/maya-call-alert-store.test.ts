import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { Database } from "@/lib/database";
import { SENDING_MS } from "@/lib/maya-call";
import { alertState, alertStateAt, mayaAlertLedger } from "@/lib/maya-call-alert-store";

describe("an alert row as the admin call page shows it", () => {
  const row = (claimedAt: string) => ({ level: "safety_concern" as const, status: "sending" as const, claimed_at: claimedAt, error: null });

  it("shows a sending claim older than 10 minutes as unknown, with the inbox instruction", () => {
    const old = new Date(Date.now() - 11 * 60_000).toISOString();
    const shown = [row(old)].map(alertState);
    expect(shown).toEqual([{ level: "safety_concern", status: "unknown", claimedAt: old, error: expect.stringContaining("check the inbox") }]);
  });

  it("keeps a fresh sending claim as sending", () => {
    const fresh = new Date().toISOString();
    expect([row(fresh)].map(alertState)[0].status).toBe("sending");
    expect(alertStateAt(row("2026-11-01T10:00:00.000Z"), Date.parse("2026-11-01T10:09:00.000Z")).status).toBe("sending");
    expect(alertStateAt(row("2026-11-01T10:00:00.000Z"), Date.parse("2026-11-01T10:11:00.000Z")).status).toBe("unknown");
  });
});

it("takes over an alert that was not sent, is unknown, or whose claim is older than a minute, and never a sent one", async () => {
  const asked: { url: URL; body: Record<string, string> }[] = [];
  const db = createClient<Database>("https://fixture.invalid", "key", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === "POST") return Response.json({ code: "23505", message: "duplicate key" }, { status: 409 });
    asked.push({ url, body: JSON.parse(String(init?.body)) });
    return Response.json([{ id: "row" }]);
  } } });
  const claim = await mayaAlertLedger(db).claim({ callId: "call", parentId: "parent", level: "safety_concern" }, {});
  expect(claim).toMatchObject({ id: "row" });
  const { url, body } = asked[0];
  const old = new Date(Date.parse(body.claimed_at) - SENDING_MS).toISOString();
  expect(url.searchParams.get("or")).toBe(`(status.in.(refused,unknown),and(status.eq.sending,claimed_at.lt.${old}))`);
  expect(url.searchParams.get("call_id")).toBe("eq.call");
  expect(url.searchParams.get("level")).toBe("eq.safety_concern");
  expect(body.status).toBe("sending");
});
