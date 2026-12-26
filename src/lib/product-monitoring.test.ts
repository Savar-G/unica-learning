import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { productAlertText } from "./product-monitoring-delivery";
import { monitorProduct, productAfter, productEvent, setProductObserver, type ProductCode } from "./product-monitoring";

beforeEach(() => { vi.clearAllMocks(); setProductObserver(null); });
afterEach(() => { setProductObserver(null); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("restricts memory health to the channel and read status", () => {
  expect(productEvent("maya.memory_read", { kind: "chat", status: "ready", callId: "11111111-1111-4111-8111-111111111111",
    child: "Mia", count: 5, text: "private" })?.attributes).toEqual({ kind: "chat", status: "ready" });
  expect(productEvent("maya.memory_read", { kind: "chat", status: "private" })).toBeNull();
});

it("drops child content, URLs, arbitrary strings, nested data, and invalid numeric attributes before observation", () => {
  const observer = vi.fn(); setProductObserver(observer);
  monitorProduct("maya.ended", { callId: "11111111-1111-4111-8111-111111111111", photoId: "Bearer secret", count: 3,
    total: Infinity, pending: -1, scored: 1.2, kind: "chat", mode: "voice", step: "Alice", flag: "safety_concern",
    name: "Alice", text: "My answer is 12", email: "parent@example.test", url: "https://private.test/token", error: Error("private"), extra: { prompt: "secret" } });
  expect(observer).toHaveBeenCalledExactlyOnceWith({ code: "maya.ended", attributes: {
    callId: "11111111-1111-4111-8111-111111111111", count: 3, kind: "chat", mode: "voice", flag: "safety_concern",
  } });
  expect(productEvent("Alice" as ProductCode, { count: 1 })).toBeNull();
  expect(productEvent("toString" as ProductCode)).toBeNull();
});

it("contains synchronous and asynchronous observer failures", async () => {
  setProductObserver(() => { throw Error("private"); });
  expect(() => monitorProduct("scan.send_accepted")).not.toThrow();
  setProductObserver(async () => { throw Error("private"); });
  monitorProduct("scan.send_accepted");
  await Promise.resolve();
});

it("keeps tasks alive through the scheduler and reports both registration and later task failure", async () => {
  const observer = vi.fn(), work = vi.fn().mockRejectedValue(Error("private")); setProductObserver(observer);
  const tasks: (() => Promise<void>)[] = [];
  expect(productAfter((task) => { tasks.push(task); }, work, "scan.check_failed")).toBe(true);
  expect(work).not.toHaveBeenCalled();
  await expect(tasks[0]()).resolves.toBeUndefined();
  expect(observer).toHaveBeenCalledExactlyOnceWith({ code: "scan.check_failed", attributes: {} });
  observer.mockClear();
  expect(productAfter(() => { throw Error("registration"); }, work, "scan.check_failed")).toBe(false);
  expect(observer).toHaveBeenCalledExactlyOnceWith({ code: "scan.check_failed", attributes: { step: "schedule" } });
});

it("reports a stopped next v2 book with its step only, never the child, the family or the problem text", () => {
  const observer = vi.fn(); setProductObserver(observer);
  for (const step of ["family", "books", "level", "snapshot", "position", "publish", "notice", "claims", "phase"]) {
    monitorProduct("workbook.v2_book_failed", { step, childId: "22222222-2222-4222-8222-222222222222", parentId: "11111111-1111-4111-8111-111111111111",
      workbookId: "33333333-3333-4333-8333-333333333333", name: "Alice", email: "parent@example.test", problems: ["Sheet times-facts"] });
    expect(observer).toHaveBeenLastCalledWith({ code: "workbook.v2_book_failed", attributes: { step } });
  }
  monitorProduct("workbook.v2_book_failed", { step: "Alice" });
  expect(observer).toHaveBeenLastCalledWith({ code: "workbook.v2_book_failed", attributes: {} });
});

it.each([
  ["retry", "Press the same Start or Restart button again"],
  ["customer_changed", "Correct that mapping before pressing Start or Restart again"],
  ["plan_found", "Deleting the family from admin would not cancel that plan"],
  ["plan_started", "A plan started for a child placed below Level 3. Check the plan in Stripe."],
  ["placement_unread", "Placement could not be read after a plan started. Check the child’s newest placement, then check the plan in Stripe."],
  ["restart_refused", "This attempt sent no plan start to Stripe. If an earlier start is still open, check it in Stripe."],
])("tells staff what to check for a %s start-hold alert", (reason, advice) => {
  const observer = vi.fn();
  setProductObserver(observer);
  const cardId = "11111111-1111-4111-8111-111111111111";
  monitorProduct("billing.lower_placement_hold", { cardId, reason, parentId: "private", name: "Private", email: "parent@example.test" });
  expect(observer).toHaveBeenCalledExactlyOnceWith({ code: "billing.lower_placement_hold", attributes: { cardId, reason } });
  const text = productAlertText(observer.mock.calls[0][0]);
  expect(text).toContain(advice);
  expect(text).toContain(cardId);
  expect(text).not.toMatch(/private|example.test/i);
});
