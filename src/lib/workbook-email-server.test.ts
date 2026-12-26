import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import type { EmailMessage, MailTransport, SendResult } from "@/lib/email-delivery";
import { planStartEmailClaim, sendPlanStartEmail, sendWorkbookNotice, workbookEmailLedger, type WorkbookNotice } from "@/lib/workbook-email-server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/stripe", () => ({ stripe: () => null, keepSavedPlan: vi.fn() }));

const notice: WorkbookNotice = { cardId: "card-1", kind: "dispatch", workbookNumber: 1, delivery: { method: "mail", carrier: "Test carrier", trackingNumber: "A123", trackingUrl: "" } };
type Row = { id: string; status: string; claim_token: string; delivery: unknown; to_address: string; subject: string; text_body: string };
function fixture() {
  const rows = new Map<string, Row>();
  let claimError = false, outcomeError = false, saved = true;
  let offer: unknown = null;
  const requests: URL[] = [];
  const db = createClient<Database>("https://fixture.invalid", "sb_secret_synthetic", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input)); requests.push(url);
      const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
      if (url.pathname.endsWith("/card_setups")) return json([{ parent_id: "parent-1", child_id: "child-1", currency: "CAD", card_saved_at: saved ? "2026-11-01T00:00:00Z" : null }]);
      if (url.pathname.endsWith("/parents")) return json([{ name: "Priya", email: "real-parent@example.com" }]);
      if (url.pathname.endsWith("/children")) return json([{ first_name: "Asha" }]);
      if (url.pathname.endsWith("/tell_family_plan_offer_v2") || url.pathname.endsWith("/family_plan_offer_v3")) return offer ? json(offer) : json({ message: "Not recorded" }, 403);
      if (url.pathname.endsWith("/rpc/claim_workbook_email")) {
        if (claimError) return json({ message: "Claim failed" }, 503);
        const p = JSON.parse(String(init?.body));
        const key = `${p.p_card_setup_id}:${p.p_kind}:${p.p_workbook_number}`;
        const old = rows.get(key);
        if (old && old.status !== "failed") return json([]);
        const row = { id: old?.id ?? `email-${rows.size}`, status: "sending", claim_token: p.p_token, delivery: p.p_delivery,
          to_address: p.p_message.to, subject: p.p_message.subject, text_body: p.p_message.text };
        rows.set(key, row);
        return json([{ id: row.id, claim_token: row.claim_token }]);
      }
      if (url.pathname.endsWith("/workbook_emails") && init?.method === "PATCH") {
        if (outcomeError) return json({ message: "Outcome failed" }, 503);
        const row = [...rows.values()].find((r) => `eq.${r.id}` === url.searchParams.get("id") && `eq.${r.claim_token}` === url.searchParams.get("claim_token") && `eq.${r.status}` === url.searchParams.get("status"));
        if (row) Object.assign(row, JSON.parse(String(init.body)));
        return json(null);
      }
      throw Error(`Unexpected request: ${url.pathname}`);
    } },
  });
  const messages: EmailMessage[] = [];
  let result: SendResult = { status: "sent", emailId: "provider-1" };
  const transport: MailTransport = { async send(m) { messages.push(m); return result; } };
  return { db, rows, messages, requests, transport, offer: (next: unknown) => { offer = next; }, failClaim: () => { claimError = true; }, failOutcome: () => { outcomeError = true; }, noCard: () => { saved = false; }, refuse: () => { result = { status: "refused", error: "Refused" }; }, unknown: () => { result = { status: "unknown", error: "Lost response" }; } };
}

describe("workbook email delivery through its public server interface", () => {
  it("concurrent ready clicks send once, separately from the shared hand/courier dispatch key", async () => {
    const f = fixture();
    const ready: WorkbookNotice = { ...notice, kind: "ready", delivery: null };
    const outcomes = await Promise.all([sendWorkbookNotice(f.db, ready, f.transport), sendWorkbookNotice(f.db, ready, f.transport)]);
    expect(outcomes.map((r) => r.status).sort()).toEqual(["busy", "sent"]);
    const dispatches = await Promise.all([
      sendWorkbookNotice(f.db, { ...notice, delivery: { method: "hand" } }, f.transport),
      sendWorkbookNotice(f.db, notice, f.transport),
    ]);
    expect(dispatches.map((r) => r.status).sort()).toEqual(["busy", "sent"]);
    expect(f.messages).toHaveLength(2);
    expect(f.messages[0].text).toContain("ready and will ship soon");
    expect(f.messages.every((m) => m.sender.to === "parent" && m.sender.from === "results-founders")).toBe(true);
    expect([...f.rows.values()].every((r) => r.status === "sent")).toBe(true);
    expect(f.requests.filter((r) => !r.pathname.endsWith("/rpc/claim_workbook_email") && !r.pathname.endsWith("/workbook_emails")).every((r) => ["/rest/v1/card_setups", "/rest/v1/parents", "/rest/v1/children"].includes(r.pathname))).toBe(true);
  });
  it("sends once under concurrent clicks and takes the recipient from the saved card's family", async () => {
    const f = fixture();
    const outcomes = await Promise.all([sendWorkbookNotice(f.db, notice, f.transport), sendWorkbookNotice(f.db, notice, f.transport)]);
    expect(outcomes.map((r) => r.status).sort()).toEqual(["busy", "sent"]);
    expect(f.messages).toHaveLength(1);
    expect(f.messages[0].to).toBe("real-parent@example.com");
    expect(f.messages[0].text).toContain("Your tracking number is A123.");
    expect(f.messages[0].sender).toEqual({ to: "parent", from: "results-founders" });
    expect(f.requests.find((u) => u.pathname.endsWith("/children"))?.searchParams.get("parent_id")).toBe("eq.parent-1");
  });
  it("puts a free month on record before the welcome email that names it, and names none when the record fails", async () => {
    for (const recorded of [true, false]) {
      const f = fixture();
      f.offer(recorded ? { monthly_cents: 7999, window: "new", ends_at: null } : null);
      await sendWorkbookNotice(f.db, { ...notice, kind: "welcome", workbookNumber: 0, delivery: null }, f.transport);
      const paths = f.requests.map((u) => u.pathname);
      const told = paths.indexOf("/rest/v1/rpc/tell_family_plan_offer_v2");
      expect(told).toBeGreaterThan(-1);
      expect(told).toBeLessThan(paths.indexOf("/rest/v1/rpc/claim_workbook_email"));
      expect(paths).not.toContain("/rest/v1/rpc/family_plan_offer_v3");
      expect(f.messages).toHaveLength(1);
      if (recorded) expect(f.messages[0].text).toContain("Your family has one free month.");
      else expect(f.messages[0].text).not.toMatch(/free month/i);
    }
  });
  it("gives each workbook a distinct notice", async () => {
    const f = fixture();
    await sendWorkbookNotice(f.db, notice, f.transport);
    await sendWorkbookNotice(f.db, { ...notice, workbookNumber: 2 }, f.transport);
    expect(f.messages).toHaveLength(2);
  });
  it("retries a definite refusal and records the corrected tracking details", async () => {
    const f = fixture(); f.refuse();
    expect((await sendWorkbookNotice(f.db, notice, f.transport)).status).toBe("refused");
    const corrected = { ...notice, delivery: { method: "hand" as const } };
    await sendWorkbookNotice(f.db, corrected, f.transport);
    expect(f.messages).toHaveLength(2);
    expect(f.messages[1].text).toContain("hand delivery");
    expect([...f.rows.values()][0].delivery).toEqual({ method: "hand" });
  });
  it("does not resend after an uncertain outcome", async () => {
    const f = fixture(); f.unknown();
    expect((await sendWorkbookNotice(f.db, notice, f.transport)).status).toBe("unknown");
    expect((await sendWorkbookNotice(f.db, notice, f.transport)).status).toBe("busy");
    expect(f.messages).toHaveLength(1);
  });
  it("keeps the send held when the provider accepted it but the outcome write failed", async () => {
    const f = fixture(); f.failOutcome();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await sendWorkbookNotice(f.db, notice, f.transport);
      expect((await sendWorkbookNotice(f.db, notice, f.transport)).status).toBe("busy");
      expect(f.messages).toHaveLength(1);
      expect([...f.rows.values()][0].status).toBe("sending");
    } finally { log.mockRestore(); }
  });
  it("sends nothing when the claim fails or no saved card is confirmed", async () => {
    const f = fixture(); f.failClaim();
    await expect(sendWorkbookNotice(f.db, notice, f.transport)).rejects.toThrow();
    expect(f.messages).toHaveLength(0);
    f.noCard();
    await expect(sendWorkbookNotice(f.db, notice, f.transport)).rejects.toThrow("card_not_saved");
    expect(f.messages).toHaveLength(0);
  });
  it("rejects an old claim's outcome after a refusal was claimed again", async () => {
    const f = fixture();
    const ledger = workbookEmailLedger(f.db, { sender: { to: "parent" }, to: "parent@example.com", subject: "Test", text: "Test" });
    const first = await ledger.claim(notice, {});
    expect(first).not.toBeNull();
    await ledger.refused(first!, "Refused");
    const second = await ledger.claim(notice, {});
    expect(second).not.toBeNull();
    await ledger.sent(first!, "old-email");
    expect([...f.rows.values()][0].status).toBe("sending");
    await ledger.sent(second!, "new-email");
    expect([...f.rows.values()][0].status).toBe("sent");
  });
});

describe("the plan start email, one per generation (review round 5 of PR #593)", () => {
  type Claim = { email_send_status: string; email_claim_token: string; email_claimed_at: string; email_text?: string; email_html?: string; monthly_cents?: number; first_charge_at?: string; family_terms?: boolean; trial_end?: string | null };
  type FamilyChild = { id: string; created_at: string; province: string };
  function planFixture(grade = 3, testFamily = false, family?: { postal: string | null; children: FamilyChild[] }) {
    const records = new Map<number, Claim>([[1, { email_send_status: "", email_claim_token: "", email_claimed_at: "" }], [2, { email_send_status: "", email_claim_token: "", email_claimed_at: "" }]]);
    const legacy: number[] = [];
    const requests: URL[] = [];
    const db = createClient<Database>("https://fixture.invalid", "sb_secret_synthetic", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        const url = new URL(String(input)); requests.push(url);
        const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        if (url.pathname.endsWith("/card_setups")) return json([{ parent_id: "parent-1", child_id: "child-1", currency: "CAD" }]);
        if (url.pathname.endsWith("/parents")) return json([{ name: "Priya", email: "real-parent@example.com", postal: family ? family.postal : "V3S 1A1", time_zone: null }]);
        if (url.pathname.endsWith("/children") && url.searchParams.get("select")?.includes("created_at")) {
          if (url.searchParams.get("parent_id") !== "eq.parent-1" || url.searchParams.get("order") !== "created_at.asc,id.asc") throw Error(`Unexpected family read: ${url.search}`);
          const rows = [...family?.children ?? [{ id: "child-1", created_at: "2026-10-01T00:00:00Z", province: "BC" }]]
            .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
          return json(rows.slice(0, Number(url.searchParams.get("limit") ?? rows.length)));
        }
        if (url.pathname.endsWith("/children")) return json([{ first_name: "Asha", province: family?.children.find((c) => c.id === "child-1")?.province ?? "BC", grade }]);
        if (url.pathname.endsWith("/test_accounts")) return json(testFamily ? [{ parent_id: "parent-1" }] : []);
        if (url.pathname.endsWith("/admin_users")) return json([]);
        if (url.pathname.endsWith("/rpc/claim_workbook_email")) { legacy.push(body.p_workbook_number); return json(legacy.length === 1 ? [{ id: "e1", claim_token: body.p_token }] : []); }
        if (url.pathname.endsWith("/workbook_emails")) return json(null);
        if (url.pathname.endsWith("/rpc/claim_plan_start_email")) {
          const row = records.get(body.p_generation)!;
          if (row.email_send_status && row.email_send_status !== "failed") return json(false);
          Object.assign(row, { email_send_status: "sending", email_claim_token: body.p_token, email_claimed_at: new Date().toISOString(), email_text: body.p_message.text, email_html: body.p_message.html });
          return json(true);
        }
        if (url.pathname.endsWith("/rpc/note_plan_start_email_send")) {
          const row = records.get(body.p_generation)!;
          if (row.email_claim_token === body.p_token) row.email_send_status = body.p_status;
          return json(true);
        }
        if (url.pathname.endsWith("/rpc/release_plan_start_email")) {
          const row = records.get(body.p_generation)!;
          if (row.email_claim_token === body.p_token) row.email_send_status = "";
          return json(true);
        }
        if (url.pathname.endsWith("/plan_starts")) return json([records.get(Number(url.searchParams.get("generation")?.replace("eq.", "")))]);
        throw Error(`Unexpected request: ${url.pathname}`);
      } },
    });
    const messages: EmailMessage[] = [];
    const transport: MailTransport = { async send(m) { messages.push(m); return { status: "sent", emailId: "provider-1" }; } };
    return { db, records, messages, transport, requests };
  }
  const key = (generation: number) => ({ cardId: "card-1", generation, price: 79.99, firstChargeAt: "2026-12-05T18:00:00.000Z", origin: "https://unica.test" });

  it.each([true, false])("reads the admitted sibling amount and first charge from its durable record (free=%s)", async free => {
    const f = planFixture(), clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(free ? "2026-12-01T18:00:00Z" : "2026-12-10T18:00:01Z"));
    Object.assign(f.records.get(1)!, { family_terms: true, monthly_cents: 5999, first_charge_at: "2026-12-10T18:00:00Z", trial_end: free ? "2026-12-10T18:00:00Z" : null });
    try { expect((await sendPlanStartEmail(f.db, key(1), f.transport)).status).toBe("sent"); } finally { clock.mockRestore(); }
    const text = f.messages[0].text;
    expect(text).toContain("CAD 59.99"); expect(text).toContain("December 10, 2026"); expect(text).not.toContain("79.99");
    expect(text).not.toMatch(/nothing has been charged|we charged/i);
    expect(text.includes("you pay nothing")).toBe(free);
    if (!free) expect(text).not.toContain("reminder 7 days");
  });

  it.each([true, false])("promises no free cancellation and no later charge when the email of a free month goes out after its end (family terms=%s)", async (terms) => {
    const f = planFixture(), clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-11T18:00:00Z")), end = "2026-12-10T18:00:00Z";
    Object.assign(f.records.get(1)!, terms ? { family_terms: true, monthly_cents: 5999, first_charge_at: end, trial_end: end } : { first_charge_at: end });
    try { expect((await sendPlanStartEmail(f.db, key(1), f.transport)).status).toBe("sent"); } finally { clock.mockRestore(); }
    const { text, html } = f.messages[0];
    expect(text).toContain("was due on December 10, 2026.");
    expect(text + html).not.toMatch(/nothing has been charged|you pay nothing|we charge up to|reminder 7 days/i);
  });

  it.each([[7 * 86400000 - 1, false], [7 * 86400000, true]])("includes the reminder promise at a remaining time of %i ms: %s", async (remaining, expected) => {
    const now = Date.parse("2026-11-10T18:00:00Z");
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const f = planFixture();
      const end = new Date(now + Number(remaining)).toISOString();
      Object.assign(f.records.get(1)!, { family_terms: true, monthly_cents: 5999, first_charge_at: end, trial_end: end });
      expect((await sendPlanStartEmail(f.db, key(1), f.transport)).status).toBe("sent");
      expect(f.messages[0].text.includes("reminder 7 days")).toBe(expected);
    } finally { clock.mockRestore(); }
  });

  it("dates the first charge in the family's zone from its oldest child, not the card's child", async () => {
    const f = planFixture(3, false, { postal: null, children: [
      { id: "child-1", created_at: "2026-11-02T00:00:00Z", province: "ON" },
      { id: "child-0", created_at: "2026-10-01T00:00:00Z", province: "BC" },
    ] });
    Object.assign(f.records.get(1)!, { family_terms: true, monthly_cents: 5999, first_charge_at: "2026-12-10T06:00:00Z", trial_end: "2026-12-10T06:00:00Z" });
    expect((await sendPlanStartEmail(f.db, key(1), f.transport)).status).toBe("sent");
    expect(f.messages[0].text).toContain("December 9, 2026");
    expect(f.messages[0].text).not.toContain("December 10, 2026");
  });

  it.each([2, 3])("uses the saved card child's stored grade and keeps the exact instructions in its claim (%i)", async (grade) => {
    const f = planFixture(grade);
    expect((await sendPlanStartEmail(f.db, key(1), f.transport)).status).toBe("sent");
    const message = f.messages[0];
    expect(message.text.includes("Maya")).toBe(grade >= 3);
    expect(message.text.split("What happens next:")[0]).not.toMatch(/\bcalls?\b|\bvoice\b/i);
    expect(f.records.get(1)?.email_text).toBe(message.text);
    expect(f.records.get(1)?.email_html).toBe(message.html);
    expect(message.html).toContain('href="https://unicalearning.com/account/feedback"');
    const child = f.requests.find((u) => u.pathname.endsWith("/children") && u.searchParams.has("id"))!.searchParams;
    expect(child.get("id")).toBe("eq.child-1");
    expect(child.get("parent_id")).toBe("eq.parent-1");
    expect(child.get("select")?.split(",")).toContain("grade");
    expect((await sendPlanStartEmail(f.db, key(1), f.transport)).status).toBe("busy");
    expect(f.messages).toHaveLength(1);
  });

  const MARKS = '3. Read the marks. You will see which questions are right and wrong. On a wrong answer, press "Explain this problem" for a simple explanation that you can use with Asha.';
  const MARKS_ONLY = "3. Read the marks. You will see which questions are right and wrong.";
  const step3 = (text: string) => text.split("\n").filter((l) => l.startsWith("3. "));
  const LATER = "3. Marks come later. Scan the pages now. Later, we will use the photos to mark Asha's work.";
  const sentAndStored = (f: ReturnType<typeof planFixture>) => {
    expect(f.messages).toHaveLength(1);
    expect(f.records.get(1)?.email_text).toBe(f.messages[0].text);
    expect(f.records.get(1)?.email_html).toBe(f.messages[0].html);
    return f.messages[0].text;
  };

  it("promises the marks only when marking is open for the card's own child at send time, and keeps the sent words in the claim", async () => {
    const f = planFixture();
    const read = vi.fn(async () => true);
    expect((await sendPlanStartEmail(f.db, key(1), f.transport, undefined, read, () => true)).status).toBe("sent");
    expect(read).toHaveBeenCalledWith(f.db, "parent-1", "child-1");
    expect(step3(sentAndStored(f))).toEqual([MARKS]);
  });

  it("with marking open and no explanation feature, keeps the marks and drops only the Explain sentence", async () => {
    const f = planFixture();
    expect((await sendPlanStartEmail(f.db, key(1), f.transport, undefined, async () => true, () => false)).status).toBe("sent");
    const text = sentAndStored(f);
    expect(step3(text)).toEqual([MARKS_ONLY]);
    expect(text).not.toContain("Explain");
  });

  it("an explanation check that throws counts as no explanation", async () => {
    const f = planFixture();
    await sendPlanStartEmail(f.db, key(1), f.transport, undefined, async () => true, () => { throw Error("no"); });
    expect(step3(sentAndStored(f))).toEqual([MARKS_ONLY]);
  });

  it("with marking closed, Explain changes nothing: the marks come later", async () => {
    const f = planFixture();
    await sendPlanStartEmail(f.db, key(1), f.transport, undefined, async () => false, () => true);
    expect(step3(sentAndStored(f))).toEqual([LATER]);
  });

  it("says the marks come later when marking is closed for the child", async () => {
    const f = planFixture();
    expect((await sendPlanStartEmail(f.db, key(1), f.transport, undefined, async () => false)).status).toBe("sent");
    const text = sentAndStored(f);
    expect(text).toContain(LATER);
    expect(text).not.toContain("Explain this problem");
  });

  it.each([
    ["throws", async () => { throw Error("plan read failed"); }],
    ["answers something other than true", async () => "open" as unknown as boolean],
  ])("fails closed when the marking read %s: the email still goes, with the later line", async (_, read) => {
    const f = planFixture();
    expect((await sendPlanStartEmail(f.db, key(1), f.transport, undefined, read)).status).toBe("sent");
    expect(sentAndStored(f)).toContain(LATER);
  });

  it("fails closed when the marking read does not answer in time", async () => {
    vi.useFakeTimers();
    try {
      const f = planFixture();
      let asked = false;
      const sending = sendPlanStartEmail(f.db, key(1), f.transport, undefined, () => { asked = true; return new Promise<boolean>(() => {}); }, () => true);
      await vi.waitFor(() => { if (!asked) throw Error("not read yet"); }, { timeout: 1000, interval: 5 });
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      await vi.advanceTimersByTimeAsync(5000);
      expect((await sending).status).toBe("sent");
      expect(step3(sentAndStored(f))).toEqual([LATER]);
    } finally { vi.useRealTimers(); }
  }, 2000);

  it("uses the product's marking rule by default: off, and test-only for a real family, give the later line; test-only for a test family gives the marks", async () => {
    vi.stubEnv("SCAN_MARKING_ENABLED", "");
    let f = planFixture();
    await sendPlanStartEmail(f.db, key(1), f.transport);
    expect(sentAndStored(f)).toContain(LATER);
    vi.stubEnv("SCAN_MARKING_ENABLED", "test-only");
    f = planFixture();
    await sendPlanStartEmail(f.db, key(1), f.transport);
    expect(sentAndStored(f)).toContain(LATER);
    vi.stubEnv("PARENT_EXPLANATION_API_KEY", "");
    f = planFixture(3, true);
    await sendPlanStartEmail(f.db, key(1), f.transport);
    expect(step3(sentAndStored(f))).toEqual([MARKS_ONLY]);
    vi.stubEnv("PARENT_EXPLANATION_API_KEY", "sk-or-synthetic");
    f = planFixture(3, true);
    await sendPlanStartEmail(f.db, key(1), f.transport);
    expect(step3(sentAndStored(f))).toEqual([MARKS]);
    vi.unstubAllEnvs();
  });

  it("two generations send two emails, and the same generation sends one", async () => {
    const f = planFixture();
    expect((await sendPlanStartEmail(f.db, key(1), f.transport)).status).toBe("sent");
    expect((await sendPlanStartEmail(f.db, key(1), f.transport)).status).toBe("busy");
    expect((await sendPlanStartEmail(f.db, key(2), f.transport)).status).toBe("sent");
    expect(f.messages).toHaveLength(2);
  });
  it("reads each generation's claim on its own", async () => {
    const f = planFixture();
    await sendPlanStartEmail(f.db, key(1), f.transport);
    expect(await planStartEmailClaim(f.db, "card-1", 1)).toBe("sent");
    expect(await planStartEmailClaim(f.db, "card-1", 2)).toBe("pending");
  });
  it("gives the claim back when the time ran out, with nothing sent, so the next send goes", async () => {
    const f = planFixture();
    expect(await sendPlanStartEmail(f.db, key(2), f.transport, () => false)).toEqual({ status: "not_sent", released: true });
    expect(f.messages).toEqual([]);
    expect((await sendPlanStartEmail(f.db, key(2), f.transport)).status).toBe("sent");
    expect(f.messages).toHaveLength(1);
  });
  it("a claim held for 10 minutes reads as unknown, as the email may have gone", async () => {
    const f = planFixture();
    Object.assign(f.records.get(1)!, { email_send_status: "sending", email_claim_token: "t", email_claimed_at: new Date(1_000_000).toISOString() });
    expect(await planStartEmailClaim(f.db, "card-1", 1, 1_000_000 + 9 * 60_000)).toBe("pending");
    expect(await planStartEmailClaim(f.db, "card-1", 1, 1_000_000 + 10 * 60_000)).toBe("unknown");
  });
});
