import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { admitted, NOT_ADMITTED } from "@/lib/email-admit";
import type { MailTransport } from "@/lib/email-delivery";
import { memoryTransport } from "@/lib/email-delivery-memory";
import { sendSheetHelpNotices } from "@/lib/sheet-help-server";

vi.mock("server-only", () => ({}));

const notice = { id: "notice", parent_id: "invented-parent", child_id: "invented-child", skill: "Long division" };
const child = "Avery";
const email = "parent@example.invalid";
const HOUR = 60 * 60 * 1000;

function fixture({ parentName = "Jordan Lee", test = false, markTestOnAdmission = false, failOutcomeWrite = false, deleteOnAdmission = false } = {}) {
  let now = Date.parse("2026-01-01T00:00:00.000Z");
  const row = { ...notice, email_state: "pending", email_due_at: new Date(now).toISOString(), email_first_attempt_at: null };
  let testLookups = 0;
  let noticeExists = true;
  const db = createClient<Database>("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const table = url.pathname.split("/").at(-1);
        if (table === "parents") return Response.json([{ email, name: parentName, deletion_requested_at: null }]);
        if (table === "test_accounts") {
          testLookups++;
          return Response.json(test || (markTestOnAdmission && testLookups > 1) ? [{ parent_id: notice.parent_id }] : []);
        }
        if (table === "child_deletions") return Response.json([]);
        if (table !== "sheet_help_notices") throw new Error(`Unstubbed table ${table}`);
        if (init?.method !== "PATCH") {
          if (url.searchParams.has("id")) return Response.json(noticeExists ? [{ child: { first_name: child } }] : []);
          const due = Date.parse(url.searchParams.get("email_due_at")?.slice(4) ?? "");
          return Response.json(["pending", "sending"].includes(row.email_state) && Date.parse(row.email_due_at) <= due ? [row] : []);
        }
        const matchesClaim = noticeExists && url.searchParams.get("email_state") === `eq.${row.email_state}` &&
          url.searchParams.get("email_due_at") === `eq.${row.email_due_at}`;
        const patch = JSON.parse(String(init.body));
        if (matchesClaim && failOutcomeWrite && patch.email_state === "sent") {
          failOutcomeWrite = false;
          return Response.json({ code: "fixture_db_timeout" }, { status: 408 });
        }
        if (matchesClaim) Object.assign(row, patch);
        return Response.json(matchesClaim ? [{ id: notice.id }] : []);
      },
    },
  });
  const mail = memoryTransport();
  const transport: MailTransport = {
    async send(message, options) {
      if (deleteOnAdmission) noticeExists = false;
      if (!(await admitted(options))) return NOT_ADMITTED;
      const previous = message.idempotencyKey && mail.delivered.find(sent => sent.idempotencyKey === message.idempotencyKey);
      return previous ? { status: "sent", emailId: previous.emailId } : mail.transport.send(message);
    },
  };
  return { mail, state: () => row.email_state, advance: (ms: number) => { now += ms; }, run: () => sendSheetHelpNotices(db, { transport, now: () => now }) };
}

describe("sheet help email", () => {
  beforeEach(() => vi.stubEnv("SHEET_HELP_NOTICES", "on"));
  afterEach(() => vi.unstubAllEnvs());

  it("delivers one email for the notice even when marking and recovery overlap", async () => {
    const f = fixture();
    await Promise.all([f.run(), f.run()]);
    await f.run();
    expect(f.mail.delivered).toHaveLength(1);
    expect(f.mail.delivered[0]).toMatchObject({
      to: email,
      subject: `${child} could use a hand with ${notice.skill}`,
      text: expect.stringContaining(`${child} has worked on the ${notice.skill} sheet three times. A short lesson with Maya, our AI Teaching Assistant, can help it click.`),
      html: expect.stringContaining(`/account/sheet-help/${notice.id}`),
      idempotencyKey: `sheet-help/${notice.id}`,
    });
    expect(f.state()).toBe("sent");
    // The approved format: the founders send it and greet the parent by first name.
    expect(f.mail.delivered[0].sender).toEqual({ to: "parent", from: "results-founders" });
    expect(f.mail.delivered[0].text.startsWith(`Hi Jordan,\n\n${child} has worked on`)).toBe(true);
  });

  it("says Hi, when the parent's name is blank", async () => {
    const f = fixture({ parentName: " " });
    await f.run();
    expect(f.mail.delivered[0].text.startsWith(`Hi,\n\n${child} has worked on`)).toBe(true);
  });

  it("never sends for a marked test account", async () => {
    const f = fixture({ test: true });
    await f.run();
    expect(f.mail.delivered).toEqual([]);
    expect(f.state()).toBe("skipped");
  });

  it("checks the test marker again immediately before the transport starts", async () => {
    const f = fixture({ markTestOnAdmission: true });
    await f.run();
    expect(f.mail.delivered).toEqual([]);
    expect(f.state()).toBe("pending");
  });

  it("refuses a claimed email when child deletion has already removed the notice and marker", async () => {
    const f = fixture({ deleteOnAdmission: true });
    await f.run();
    expect(f.mail.delivered).toEqual([]);
  });

  it("recovers a lost provider response without sending another email", async () => {
    const f = fixture();
    f.mail.answerNext("lose_answer");
    await f.run();
    expect(f.state()).toBe("sending");
    f.advance(HOUR);
    await f.run();
    expect(f.mail.delivered).toHaveLength(1);
    expect(f.state()).toBe("sent");
  });

  it("recovers an outcome write that failed after email delivery", async () => {
    const f = fixture({ failOutcomeWrite: true });
    await f.run();
    expect(f.state()).toBe("sending");
    f.advance(HOUR);
    await Promise.all([f.run(), f.run()]);
    expect(f.state()).toBe("sent");
    expect(f.mail.delivered).toHaveLength(1);
  });

  it("sends a previously undelivered notice on retry", async () => {
    const f = fixture();
    f.mail.answerNext("no_answer");
    await f.run();
    expect(f.mail.delivered).toHaveLength(0);
    f.advance(HOUR);
    await f.run();
    expect(f.state()).toBe("sent");
    expect(f.mail.delivered).toHaveLength(1);
  });

  it("stops retrying after the provider request key window", async () => {
    const f = fixture();
    f.mail.answerNext("lose_answer");
    await f.run();
    f.advance(23 * HOUR);
    await f.run();
    expect(f.mail.delivered).toHaveLength(1);
    expect(f.state()).toBe("unknown");
  });
});
