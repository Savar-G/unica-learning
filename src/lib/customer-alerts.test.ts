import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { alertName, CUSTOMER_ALERT_KINDS, customerAlertText, type CustomerAlertRow } from "./customer-alerts";

const parent = "11111111-1111-4111-8111-111111111111", call = "22222222-2222-4222-8222-222222222222";
const row = (kind: string, extra: Partial<CustomerAlertRow> = {}): CustomerAlertRow =>
  ({ key: `${kind}:1`, kind, parent_id: parent, parent_name: "Sarah", child_name: "Mia", test: false, detail: {}, ...extra });
const words = (kind: string, extra: Partial<CustomerAlertRow> = {}) => customerAlertText(row(kind, extra))?.replace(/ <[^>]+>$/, "");

const DETAIL = { pages: 3, book: 2, blank: 0, late: 0, waiting: 0, grade: 4, weeks: 2, id: call, mode: "chat", turns: 6, seconds: 300, solved: true, level: "safety_concern", product: "maya" };

it("knows every kind the database can queue, and no others", () => {
  const folder = "supabase/migrations", file = readdirSync(folder).find((name) => name.endsWith("_customer_alerts.sql"));
  const sql = readFileSync(`${folder}/${file}`, "utf8").split("create function public.customer_alert_moments")[1].split("$$;")[0];
  const queued = new Set([...sql.matchAll(/^ *(?:union all )?select '[a-z_]+:' \|\| .*?, '([a-z_]+)', /gm)].map((m) => m[1]));
  for (const m of sql.matchAll(/(?:then|else) '((?:plan|maya)_?[a-z]*)'/g)) queued.add(m[1]);
  for (const reason of ["failed", "stalled", "waiting"]) queued.add(`workbook_${reason}`);
  expect([...queued].sort()).toEqual([...CUSTOMER_ALERT_KINDS].sort());
});

it.each(CUSTOMER_ALERT_KINDS)("writes a plain sentence with one admin link: %s", (kind) => {
  for (const extra of [{ detail: DETAIL }, { parent_name: null, child_name: null, detail: DETAIL }, { parent_id: null, parent_name: null, child_name: null, detail: null }]) {
    const text = customerAlertText(row(kind, extra))!;
    expect(text).toMatch(/^\S+ [A-Z].*[.)] <https:\/\/unicalearning\.com\/admin\/[a-z0-9/-]*\|[A-Z][a-z A-Z]+>$/);
    expect(text).not.toMatch(/undefined|null|NaN|\u2014|  /);
    expect(text.match(/</g)).toHaveLength(1);
  }
  expect(customerAlertText(row(kind, { test: true, detail: DETAIL }))).toMatch(/^🧪 \*Test:\* /u);
});

it("says who did what", () => {
  expect(words("account", { detail: { grade: 4 } })).toBe("🎉 Sarah created an account for Mia (Grade 4).");
  expect(words("account", { child_name: null })).toBe("🎉 Sarah created an account.");
  expect(words("test_finished", { detail: { grade: 0 } })).toBe("✅ Mia finished the free assessment (Kindergarten).");
  expect(words("test_started", { parent_id: null, parent_name: null, child_name: null, detail: { grade: 3 } })).toBe("📝 Someone started the free assessment (Grade 3).");
  expect(words("card_saved")).toBe("💳 Sarah saved a payment card for Mia. Next, someone on our team starts the plan once Workbook 1 arrives.");
  expect(words("plan_paused", { detail: { weeks: 1 } })).toBe("⏸️ Sarah paused Mia's plan for 1 week.");
  expect(words("quiet", { detail: { book: 1 } })).toBe("💤 Mia's Workbook 1 arrived at least 4 days ago, and no pages have been scanned yet.");
});

it("describes a scan by what still needs someone", () => {
  expect(words("scan", { detail: { pages: 3, book: 2 } })).toBe("📷 Mia's family scanned 3 pages of Workbook 2. Marking is done.");
  expect(words("scan", { detail: { pages: 1, book: 2, blank: 1 } })).toBe("📷 Mia's family scanned 1 page of Workbook 2. 1 page was not filled in completely.");
  expect(words("scan", { detail: { pages: 5, book: 2, late: 2, waiting: 1 } }))
    .toBe("⚠️ Mia's family scanned 5 pages of Workbook 2. Marking is not finished for 2 pages after 15 minutes. Please check. 1 answer needs someone on our team to mark it.");
});

it("describes a Maya session by its length, and a safety flag by its urgency", () => {
  expect(words("maya", { detail: { id: call, mode: "chat", turns: 1 } })).toBe("💬 Mia sent Maya 1 message.");
  expect(words("maya", { detail: { id: call, mode: "voice", seconds: 290, solved: true } })).toBe("💬 Mia talked with Maya for 5 minutes and solved the question.");
  expect(words("maya", { detail: { id: call, mode: "voice", seconds: 12 } })).toBe("💬 Mia talked with Maya for less than a minute.");
  expect(words("maya_flag", { detail: { id: call, level: "safety_immediate" } })).toBe("🚨 Mia may be in danger now, based on something said to Maya. Please read it right away.");
  expect(words("maya_flag", { detail: { id: call, level: "a_new_level" } })).toBe("🚨 Mia may not be safe, based on something said to Maya. Please read it today.");
  expect(customerAlertText(row("maya_flag", { detail: { id: call, level: "safety_concern" } }))).toContain(`/admin/maya/${call}|`);
});

it("keeps Slack markup, links and mentions out of names and details", () => {
  expect(alertName("<!channel>")).toBe("channel");
  expect(alertName("<https://evil.test|Mia>")).toBe("httpseviltestMia");
  expect(alertName("*_~`&@")).toBeNull();
  expect(alertName("Zoë-Anne")).toBe("Zoë-Anne");
  expect(alertName("D’Arcy")).toBe("D’Arcy");
  expect(alertName("美玲")).toBe("美玲");
  expect(alertName("a".repeat(80))).toHaveLength(30);
  const text = customerAlertText(row("maya", { child_name: "<!here>", detail: { id: "x|<https://evil.test>", turns: "9" } }))!;
  expect(text).toBe("💬 here sent Maya 0 messages. <https://unicalearning.com/admin/maya/|Read it>");
});

it("writes nothing for a kind it does not know", () => {
  expect(customerAlertText(row("something_new"))).toBeNull();
  expect(customerAlertText(row("constructor"))).toBeNull();
});
