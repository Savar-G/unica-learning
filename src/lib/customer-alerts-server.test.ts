import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";

vi.mock("server-only", () => ({}));
import { sendCustomerAlerts } from "./customer-alerts-server";

const webhook = new URL("https://hooks.slack.com/services/TEXAMPLE/BEXAMPLE/synthetic-secret");
const row = (key: string, kind = "feedback") => ({ key, kind, parent_id: null, parent_name: "Sarah", child_name: null, test: false, detail: {} });

function setup(rows: unknown, options: { finishError?: boolean; claimError?: boolean } = {}) {
  const finished: string[] = [], request = vi.fn<typeof fetch>().mockImplementation(async () => new Response("ok")), sleep = vi.fn(async () => {});
  const rpc = vi.fn(async (name: string, args?: { p_keys: string[] }) => {
    if (name === "claim_customer_alerts") return { data: rows, error: options.claimError ? { message: "PRIVATE" } : null };
    if (name !== "finish_customer_alerts") throw Error(`unexpected ${name}`);
    if (options.finishError) return { data: null, error: { message: "PRIVATE" } };
    finished.push(...args!.p_keys);
    return { data: 1, error: null };
  });
  const run = (now = () => 0) => sendCustomerAlerts({ rpc } as unknown as SupabaseClient<Database>, { webhook, endAt: 100, request, sleep, now });
  return { run, request, sleep, finished };
}

it("sends each message on its own, spaced out, and marks it sent only after Slack takes it", async () => {
  const s = setup([row("a"), row("b")]);
  expect(await s.run()).toEqual({ sent: 2, failed: 0, unknown: 0 });
  expect(s.finished).toEqual(["a", "b"]);
  expect(s.sleep).toHaveBeenCalledExactlyOnceWith(1_100);
  expect(JSON.parse(String(s.request.mock.calls[0][1]?.body))).toEqual({
    text: "💡 Sarah sent us feedback. <https://unicalearning.com/admin/feedback|Read the feedback>", unfurl_links: false, unfurl_media: false,
  });
});

it("stops at the first refused message and leaves it and the rest to be sent later", async () => {
  const s = setup([row("a"), row("b"), row("c")]);
  s.request.mockResolvedValueOnce(new Response("ok")).mockResolvedValueOnce(new Response("no", { status: 429 }));
  expect(await s.run()).toEqual({ sent: 1, failed: 1, unknown: 0 });
  expect(s.finished).toEqual(["a"]);
  expect(s.request).toHaveBeenCalledTimes(2);
});

it("skips a kind it does not know without marking it sent, and still sends the others", async () => {
  const s = setup([row("a", "newer_kind"), row("b")]);
  expect(await s.run()).toEqual({ sent: 1, failed: 0, unknown: 1 });
  expect(s.finished).toEqual(["b"]);
});

it("stops when its time is up", async () => {
  const s = setup([row("a"), row("b")]);
  let at = 0;
  expect(await s.run(() => (at += 60))).toEqual({ sent: 1, failed: 0, unknown: 0 });
});

it("fails without private details when the database does", async () => {
  await expect(setup(null, { claimError: true }).run()).rejects.toThrow("customer_alerts_claim");
  await expect(setup([row("a")], { finishError: true }).run()).rejects.toThrow("customer_alerts_finish");
});
