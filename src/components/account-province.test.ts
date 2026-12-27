// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountSignup, FinishAccount } from "@/components/account-signup";

const { replace, sendCode, verifyCode } = vi.hoisted(() => ({ replace: vi.fn(), sendCode: vi.fn(), verifyCode: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, replace, push: () => undefined }) }));
vi.mock("@/lib/supabase-browser", () => ({
  browserClient: () => ({ auth: { signInWithOtp: sendCode, verifyOtp: verifyCode } }),
}));
const events = vi.hoisted(() => vi.fn());
vi.mock("@/lib/track", () => ({ track: events, collectSource: () => ({}) }));

const fetched = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;

async function show(element: ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(element));
}

const field = <T extends HTMLElement>(id: string) => host.querySelector<T>(`#${id}`)!;

async function type(id: string, value: string) {
  const input = field<HTMLInputElement>(id);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function choose(id: string, value: string) {
  const select = field<HTMLSelectElement>(id);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const submit = () => act(async () => {
  host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
});

beforeEach(() => {
  fetched.mockReset().mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  replace.mockClear();
  sendCode.mockReset().mockResolvedValue({ error: null });
  verifyCode.mockReset();
  events.mockClear();
  vi.stubGlobal("fetch", fetched);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the province on the signup form", () => {
  it.each([["laptop or tablet", false], ["phone", true]])("starts empty on a %s", async (_, phone) => {
    await show(createElement(AccountSignup, { phone }));
    const province = field<HTMLSelectElement>("a-c-province");
    expect(province.value).toBe("");
    expect(province.selectedOptions[0].textContent).toBe("Choose a location");
    expect(province.querySelector('option[value="other"]')?.textContent).toContain("United States");
  });

  it("stops the signup until the parent chooses one", async () => {
    await show(createElement(AccountSignup, {}));
    await type("a-name", "Priya Shah");
    await type("a-email", "priya@family.ca");
    await type("a-telephone", "604 555 0123");
    await type("a-password", "a-long-password");
    await type("a-c-first", "Asha");
    await submit();
    expect(field("a-c-province").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement?.id).toBe("a-c-province");
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("the province on the finish form", () => {
  const finishForm = createElement(FinishAccount, { name: "Priya Shah", email: "priya@family.ca", needsPassword: false });

  it("starts empty", async () => {
    await show(finishForm);
    const province = field<HTMLSelectElement>("f-c-province");
    expect(province.value).toBe("");
    expect(province.selectedOptions[0].textContent).toBe("Choose a location");
    expect(province.querySelector('option[value="other"]')?.textContent).toContain("United States");
  });

  it("sends nothing until the parent chooses one, then sends that province", async () => {
    await show(finishForm);
    await type("f-telephone", "604 555 0123");
    await type("f-c-first", "Asha");
    await submit();
    expect(field("f-c-province").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement?.id).toBe("f-c-province");
    expect(fetched).not.toHaveBeenCalled();

    await choose("f-c-province", "ON");
    await submit();
    expect(fetched).toHaveBeenCalledTimes(1);
    const [url, init] = fetched.mock.calls[0];
    expect(url).toBe("/api/account/finish");
    expect(JSON.parse(String(init?.body)).child).toMatchObject({ firstName: "Asha", province: "ON" });
    expect(JSON.parse(String(init?.body)).phone).toBe("604 555 0123");
    expect(String(url)).not.toContain("604");
    expect(JSON.stringify(events.mock.calls)).not.toContain("604 555 0123");
  });
});

it.each([false, true])("sends a verification code and reaches only confirmation after a successful finish (phone=%s)", async (phone) => {
  await show(createElement(AccountSignup, { phone }));
  await type("a-name", "Test Parent");
  await type("a-email", "parent@example.invalid");
  await type("a-telephone", "604 555 0123");
  if (!phone) await type("a-password", "synthetic-password");
  await type("a-c-first", "Sam");
  await choose("a-c-province", "BC");
  await submit();
  expect(sendCode).toHaveBeenCalledExactlyOnceWith({ email: "parent@example.invalid", options: { shouldCreateUser: true } });
  expect(document.activeElement?.id).toBe("a-code");
  expect(fetched).not.toHaveBeenCalled();

  verifyCode.mockResolvedValueOnce({ error: { status: 403, code: "otp_expired" } }).mockResolvedValueOnce({ error: null });
  await type("a-code", "123456");
  await submit();
  expect(fetched).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();

  fetched.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, paused: true })));
  await type("a-code", "654321");
  await submit();
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(fetched.mock.calls[0][0]).toBe("/api/account/finish");
  expect(replace).toHaveBeenCalledExactlyOnceWith("/signup/thanks");
});

it("returns focus to a rejected password and retries without verifying the same address twice", async () => {
  await show(createElement(AccountSignup, {}));
  await type("a-name", "Test Parent");
  await type("a-email", "parent@example.invalid");
  await type("a-telephone", "604 555 0123");
  await type("a-password", "synthetic-password");
  await type("a-c-first", "Sam");
  await choose("a-c-province", "BC");
  await submit();
  verifyCode.mockResolvedValueOnce({ error: null });
  fetched.mockResolvedValueOnce(Response.json({ ok: false, error: "weak_password" }));
  await type("a-code", "123456");
  await submit();
  expect(document.activeElement?.id).toBe("a-password");
  expect(replace).not.toHaveBeenCalled();
  await type("a-password", "replacement-password");
  await submit();
  expect(sendCode).toHaveBeenCalledOnce();
  expect(verifyCode).toHaveBeenCalledOnce();
  expect(fetched).toHaveBeenCalledTimes(2);
  expect(replace).toHaveBeenCalledOnce();
});

it("takes a successful alternate account completion to the same confirmation", async () => {
  fetched.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, paused: true })));
  await show(createElement(FinishAccount, { name: "Test Parent", email: "parent@example.invalid", needsPassword: false }));
  await type("f-telephone", "604 555 0123");
  await type("f-c-first", "Sam");
  await choose("f-c-province", "BC");
  await submit();
  expect(replace).toHaveBeenCalledExactlyOnceWith("/signup/thanks");
});

it("warns about a bad promo code and still lets the signup go through the email code", async () => {
  await show(createElement(AccountSignup, { phone: true }));
  await type("a-name", "Test Parent");
  await type("a-email", "parent@example.invalid");
  await type("a-telephone", "604 555 0123");
  await type("a-c-first", "Sam");
  await choose("a-c-province", "BC");
  await type("a-promo-code", "BAD");
  await act(async () => {
    field("a-promo-code").focus();
    field("a-promo-code").blur();
  });
  expect(field("a-promo-code").getAttribute("aria-invalid")).toBe("true");
  expect(host.querySelector("#e-a-promo-code")?.textContent).toBe("That promo code is not valid. You can still sign up.");
  await submit();
  expect(sendCode).toHaveBeenCalledTimes(1);
  verifyCode.mockResolvedValueOnce({ error: null });
  await type("a-code", "123456");
  await submit();
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(fetched.mock.calls[0][1]?.body))).toMatchObject({ promoCode: "BAD" });
});
