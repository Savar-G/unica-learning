import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { memoryTransport } from "@/lib/email-delivery-memory";
import { sendSheetHelpNotices } from "@/lib/sheet-help-server";

vi.mock("server-only", () => ({}));

const notice = { id: "notice", parent_id: "invented-parent", child_id: "invented-child", skill: "Long division" };
const email = "parent@example.invalid";

function fixture({ test = false, markTestOnAdmission = false } = {}) {
  let state = "pending";
  let testLookups = 0;
  const db = createClient<Database>("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const table = url.pathname.split("/").at(-1);
        if (table === "parents") return Response.json([{ email, deletion_requested_at: null }]);
        if (table === "test_accounts") {
          testLookups++;
          return Response.json(test || (markTestOnAdmission && testLookups > 1) ? [{ parent_id: notice.parent_id }] : []);
        }
        if (table === "child_deletions") return Response.json([]);
        if (table !== "sheet_help_notices") throw new Error(`Unstubbed table ${table}`);
        if (init?.method !== "PATCH") return Response.json(state === "pending" ? [notice] : []);
        const matchesState = url.searchParams.get("email_state") === `eq.${state}`;
        const patch = JSON.parse(String(init.body));
        if (matchesState) state = patch.email_state;
        return Response.json(matchesState ? [{ id: notice.id }] : []);
      },
    },
  });
  const mail = memoryTransport();
  return { mail, state: () => state, run: () => sendSheetHelpNotices(db, { transport: mail.transport }) };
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
      subject: expect.stringContaining(notice.skill),
      html: expect.stringContaining(`/account/sheet-help/${notice.id}`),
    });
    expect(f.state()).toBe("sent");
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

  it("keeps the send claim when the transport may have delivered the email", async () => {
    const f = fixture();
    f.mail.answerNext("lose_answer");
    await f.run();
    await f.run();
    expect(f.mail.delivered).toHaveLength(1);
    expect(f.state()).toBe("unknown");
  });
});
