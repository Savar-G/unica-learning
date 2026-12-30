import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";

vi.mock("server-only", () => ({}));
import { sendCustomerAlerts } from "./customer-alerts-server";

const webhook = new URL("https://hooks.slack.com/services/TEXAMPLE/BEXAMPLE/synthetic-secret");
const row = (key: string, kind = "feedback") => ({ key, kind, parent_id: null, parent_name: "Sarah", child_name: null, test: false, detail: {} });

function setup(rows: unknown, options: { finishError?: boolean; claimError?: boolean; activityWebhook?: URL | null } = {}) {
  const finished: string[] = [], request = vi.fn<typeof fetch>().mockImplementation(async () => new Response("ok")), sleep = vi.fn(async () => {});
  const rpc = vi.fn(async (name: string, args?: { p_keys: string[] }) => {
    if (name === "claim_customer_alerts") return { data: rows, error: options.claimError ? { message: "PRIVATE" } : null };
    if (name !== "finish_customer_alerts") throw Error(`unexpected ${name}`);
    if (options.finishError) return { data: null, error: { message: "PRIVATE" } };
    finished.push(...args!.p_keys);
    return { data: 1, error: null };
  });
  const run = (now = () => 0) => sendCustomerAlerts({ rpc } as unknown as SupabaseClient<Database>, { webhook, activityWebhook: options.activityWebhook, endAt: 100, request, sleep, now });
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

it("keeps going past a refused message and leaves only that one to be sent later", async () => {
  const s = setup([row("a"), row("b"), row("c")]);
  s.request.mockResolvedValueOnce(new Response("ok")).mockResolvedValueOnce(new Response("no", { status: 400 }));
  expect(await s.run()).toEqual({ sent: 2, failed: 1, unknown: 0 });
  expect(s.finished).toEqual(["a", "c"]);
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

const child = "11111111-1111-4111-8111-111111111111";
const activityWebhook = new URL("https://hooks.slack.com/services/test/customer/synthetic");
const scan = (key: string, stage: string, product = false, detail: Record<string, unknown> = {}) => ({
  ...row(key, product ? "scan_problem" : "scan_activity"), child_name: "Mia", detail: { child, book: 2, stage, ...detail },
});

it("batches repeated retakes without hiding unsent pages, and retries only the refused Slack message", async () => {
  const retakes = Array.from({ length: 30 }, (_, i) => scan(String(i), "alignment", true));
  const s = setup([...retakes, scan("u", "unsent", true), scan("s", "saved")], { activityWebhook });
  s.request.mockResolvedValueOnce(new Response("busy", { status: 429 }));
  expect(await s.run()).toEqual({ sent: 1, failed: 1, unknown: 0 });
  expect(s.finished).toEqual(["s"]);
  expect(s.request.mock.calls.map(c => c[0])).toEqual([webhook, activityWebhook]);
  const messages = s.request.mock.calls.map(c => JSON.parse(String(c[1]?.body)).text);
  expect(messages[0]).toContain("30 attempts. 1 page still had not been sent for marking after 15 minutes.");
  expect(messages[0]).toContain(`/admin/customer-activity?child=${child}|See activity`);
  expect(messages[1]).toContain("1 page saved, awaiting submission");
});

it("keeps siblings, test accounts, books and unknown stages apart and uses only safe fields", async () => {
  const s = setup([scan("a", "submitted"), scan("b", "complete", false, { private: "SECRET" }),
    scan("c", "team", false, { waiting: 2, child: "22222222-2222-4222-8222-222222222222" }),
    { ...scan("d", "complete"), test: true, child_name: "<!here>" }, scan("e", "unfinished", false, { book: 3 }),
    scan("x", "constructor"), scan("y", "saved", false, { child: "SECRET|<!channel>" })]);
  expect(await s.run()).toEqual({ sent: 4, failed: 0, unknown: 2 });
  expect(s.finished).toEqual(["a", "b", "c", "d", "e"]);
  const bodies = s.request.mock.calls.map(c => JSON.parse(String(c[1]?.body)));
  expect(bodies[0].text).toContain("1 page sent for marking. Marking complete for 1 page.");
  expect(bodies[1].text).toContain("2 answers need a team mark.");
  expect(bodies[2].text).toMatch(/^🧪 \*Test:\*/u);
  expect(bodies[3].text).toContain("Workbook 3. 1 page looked unfinished");
  expect(JSON.stringify(bodies)).not.toMatch(/SECRET|<!here>|<!channel>|synthetic/);
  expect(s.request.mock.calls.every(c => c[0] === webhook)).toBe(true);
});

it("keeps Product Alerts working when a configured activity destination is invalid", async () => {
  const s = setup([scan("a", "requested"), scan("b", "failed", true, { waiting: 1 })], { activityWebhook: null });
  expect(await s.run()).toEqual({ sent: 1, failed: 1, unknown: 0 });
  expect(s.finished).toEqual(["b"]);
  expect(s.request.mock.calls[0][0]).toEqual(webhook);
  expect(s.request.mock.calls[0][1]?.body).toContain("ran out of retries for 1 page. 1 answer needs a team mark.");
});

it("links open reviews to the photo queue and reports resolved reviews separately", async () => {
  const s = setup([scan("a", "requested"), scan("x", "dismissed"), scan("b", "placed", false, { book: 3 }),
    scan("c", "dismissed", false, { book: 3 }), scan("d", "requested", false, { book: 3, resolved: true })]);
  await s.run();
  expect(s.request.mock.calls[0][1]?.body).toContain("/admin/scans/manual-review|Check the photos");
  expect(s.request.mock.calls[1][1]?.body).toContain("matched 1 photo to the workbook. The team dismissed 1 photo.");
  expect(s.request.mock.calls[1][1]?.body).not.toContain("manual-review");
});
