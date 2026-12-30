// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChildView } from "@/lib/parent-view";

const address = vi.hoisted(() => ({ pathname: "/account", child: null as string | null }));
vi.mock("next/navigation", () => ({
  usePathname: () => address.pathname,
  useSearchParams: () => new URLSearchParams(address.child ? { [address.pathname === "/account/scan" ? "c" : "child"]: address.child } : {}),
}));
vi.mock("next/link", () => ({
  default: ({ children, href, prefetch, ...props }: { children: ReactNode; href: string; prefetch?: boolean }) =>
    createElement("a", { ...props, href, "data-prefetch": String(prefetch) }, children),
}));

import { ParentShell } from "@/components/parent-shell";
import { ParentHome } from "@/components/parent-home";
import { MayaNoticeCard } from "@/components/parent-home-rows";
import { DeskButton } from "@/components/parent-desk-button";

const kid = (id: string): ChildView => ({
  id, firstName: id, schoolGrade: 3, stage: "first_book_coming", opensOn: "overview", tabs: ["overview", "assessment", "account"], readOnly: false,
  currentWorkbook: { number: 1 } as ChildView["currentWorkbook"], reportIds: [], finishedTests: [],
});
const kids = [kid("asha"), kid("omar")];

const shellProps = { remembered: "asha", pinSet: true, timeZoneSaved: true, children: null };
let root: Root, host: HTMLDivElement, savedCookies: string[];
const go = async (pathname: string, child: string | null = null) => {
  address.pathname = pathname;
  address.child = child;
  await act(async () => root.render(createElement(ParentShell, { ...shellProps, kids })));
};
const openMore = async () => {
  const more = host.querySelector<HTMLButtonElement>(".pd-bar button[aria-haspopup]");
  if (more?.getAttribute("aria-expanded") !== "true") await act(async () => more?.click());
};
const deskChild = async () => {
  await openMore();
  return host.querySelector<HTMLInputElement>('.pd-sheet form[action="/api/desk/open"] input[name="child"]')?.value;
};
const shownName = () => host.querySelector(".pd-side .pd-kid b")?.textContent;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  savedCookies = [];
  vi.spyOn(document, "cookie", "set").mockImplementation((value: string) => { savedCookies.push(value); });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it("waits for navigation before fetching account links in the shell and on Home", async () => {
  address.pathname = "/account";
  address.child = "asha";
  const child: ChildView = { ...kid("asha"), tabs: ["overview", "workbooks", "scan_pages", "progress", "account"] };
  const home = createElement(ParentHome, {
    now: 0, zone: "America/Vancouver", parentName: null, pinSet: false, learning: { href: "/account/learning/asha" },
    notices: createElement(MayaNoticeCard), desk: createElement(DeskButton, { child, pinSet: false }),
    overview: {
      child, resultPreparing: false, resultLate: false, onTheWay: 2, weekLine: null, scanPrompt: null,
      week: [{ label: "Mon", state: "today" }],
      workbook: { number: 1, doneDays: 0, totalDays: 10, today: { day: 1, label: "Today", title: null } },
      skills: null, highlights: ["First day"], summaryMonth: null, masteredThisWeek: 0, next: null,
    },
  });
  await act(async () => root.render(createElement(ParentShell, { ...shellProps, kids: [child, kid("omar")], pinSet: false }, home)));
  await openMore();
  const links = [...host.querySelectorAll<HTMLAnchorElement>('a[href^="/account"]')];
  expect(links.map(a => a.getAttribute("href"))).toEqual(expect.arrayContaining([
    "/account?child=omar", "/account/workbooks/asha?day=1#day-1", "/account/scan", "/account/progress/asha", "/account/settings",
  ]));
  expect(links.filter(a => a.dataset.prefetch !== "false").map(a => a.getAttribute("href"))).toEqual([]);
});

describe("the frame keeps the child in view across pages", () => {
  it("stays on the child the parent selected when a page's address names no child", async () => {
    await go("/account");
    expect(shownName()).toBe("asha");
    await go("/account", "omar");
    expect(shownName()).toBe("omar");
    await go("/account/settings");
    expect(shownName()).toBe("omar");
    expect(await deskChild()).toBe("omar");
    expect(savedCookies.at(-1)).toContain("omar");
  });
  it("follows a link to one child's scanner, and stays on that child after it", async () => {
    await go("/account");
    await go("/account/scan", "omar");
    expect(shownName()).toBe("omar");
    expect(savedCookies.at(-1)).toContain("omar");
    await go("/account/scan");
    expect(shownName()).toBe("omar");
  });
  it("opens on the remembered child at page load", async () => {
    await go("/account/settings");
    expect(shownName()).toBe("asha");
  });
});

describe("the sidebar (frame 01)", () => {
  it("holds the wordmark, the child switcher, Home, the child's learning, the family's pages, Help, feedback and the parent", async () => {
    address.pathname = "/account";
    address.child = "omar";
    await act(async () => root.render(createElement(ParentShell, { ...shellProps, kids, parent: { name: "Ana Lopez", email: "ana@example.com" } })));
    const side = host.querySelector(".pd-side")!;
    expect(side.querySelector(".pd-side-logo .logo")).not.toBeNull();
    expect(side.querySelector("details.pd-switch summary.pd-kid b")?.textContent).toBe("omar");
    expect(side.querySelector(".pd-kid-text span")?.textContent).toBe("Grade 3");
    expect(Array.from(side.querySelectorAll(".pd-nav > *")).map(e => e.textContent)).toEqual(["Home", "omar's learning", "Assessment", "Your family", "Plan and billing", "Settings"]);
    expect(side.querySelector('.pd-nav a[href="/account?child=omar"]')?.getAttribute("aria-current")).toBe("page");
    expect(Array.from(side.querySelectorAll(".pd-side-foot a")).map(a => a.textContent)).toEqual(["Help", "Give feedback"]);
    expect(side.querySelector(".pd-parent-text")?.textContent).toBe("Anaana@example.com");
    expect(side.querySelector("form, .pd-desk")).toBeNull();
  });
  it("marks Plan and billing and Settings as their own pages", async () => {
    await go("/account/plan");
    expect(host.querySelector('.pd-side a[aria-current="page"]')?.textContent).toBe("Plan and billing");
    await go("/account/pin");
    expect(host.querySelector('.pd-side a[aria-current="page"]')?.textContent).toBe("Settings");
  });
  it("lists every child in the switcher with a check on the shown one, and links Add a child", async () => {
    await go("/account", "omar");
    const pop = host.querySelector(".pd-side .pd-switch-pop")!;
    expect(pop.querySelector(".pd-switch-head")?.textContent).toBe("Your children");
    expect(Array.from(pop.querySelectorAll(".pd-switch-list a")).map(a => [a.getAttribute("href"), a.getAttribute("aria-current")])).toEqual([["/account?child=asha", null], ["/account?child=omar", "true"]]);
    expect(pop.querySelectorAll(".pd-switch-check")).toHaveLength(1);
    expect(pop.querySelector("a.pd-switch-add")?.getAttribute("href")).toBe("/account/settings");
    expect(host.querySelector(".pd-phone-head summary.pd-kid")?.getAttribute("aria-label")).toBe("omar. Change child");
  });
  it("shows the child's region beside the grade when the family has one", async () => {
    await act(async () => root.render(createElement(ParentShell, { ...shellProps, kids: [{ ...kid("asha"), region: "BC" }] })));
    expect(host.querySelector(".pd-side .pd-kid-text span")?.textContent).toBe("Grade 3, BC");
  });
});

describe("the desk on a phone (frame P13)", () => {
  it("opens the desk from the More sheet, as a form to the desk route, once", async () => {
    await go("/account", "omar");
    expect(host.querySelector('form[action="/api/desk/open"]')).toBeNull();
    await openMore();
    expect(host.querySelector("dialog.pd-sheet-dialog .pd-sheet")).not.toBeNull();
    expect(host.querySelector('.pd-sheet form[action="/api/desk/open"] button')?.textContent).toBe("Open omar's desk");
    expect(host.querySelectorAll('form[action="/api/desk/open"]')).toHaveLength(1);
  });
  it("offers Set your PIN, not the desk form, until a PIN is set", async () => {
    await act(async () => root.render(createElement(ParentShell, { ...shellProps, pinSet: false, kids })));
    await openMore();
    expect(host.querySelector('form[action="/api/desk/open"]')).toBeNull();
    expect(host.querySelector('.pd-sheet a[href="/account/pin?desk=1"]')?.textContent).toBe("Set your PIN");
  });
  it("has no desk before the first workbook ships", async () => {
    await act(async () => root.render(createElement(ParentShell, { ...shellProps, kids: [{ ...kid("asha"), currentWorkbook: null }] })));
    await openMore();
    expect(host.querySelector(".pd-sheet")).not.toBeNull();
    expect(host.querySelector('.pd-sheet :is(form, a[href^="/account/pin"])')).toBeNull();
  });
});

describe("the phone frame (frame P13)", () => {
  it("puts Home in the bar with More, and the rest of the pages in the More sheet", async () => {
    await go("/account", "omar");
    expect(Array.from(host.querySelectorAll(".pd-bar > *")).map(e => e.textContent)).toEqual(["Home", "More"]);
    await openMore();
    expect(Array.from(host.querySelectorAll(".pd-sheet .pd-nav-item")).map(e => e.textContent)).toEqual(["Assessment", "Plan and billing", "Settings", "Help", "Give feedback", "Open omar's desk"]);
  });
  it("opens More as a modal sheet with a Close button, closes on Close, Escape and the backdrop, and puts focus back on More", async () => {
    const modal = vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (this: HTMLDialogElement) { this.open = true; });
    await go("/account", "omar");
    const more = host.querySelector<HTMLButtonElement>(".pd-bar button[aria-haspopup]")!;
    const sheet = () => host.querySelector<HTMLDialogElement>("dialog.pd-sheet-dialog");
    const shut = async (how: (dialog: HTMLDialogElement) => void) => {
      await openMore();
      expect(sheet()?.open).toBe(true);
      expect(more.getAttribute("aria-expanded")).toBe("true");
      expect(document.activeElement?.textContent).toBe("Assessment");
      await act(async () => how(sheet()!));
      expect(sheet()).toBeNull();
      expect(more.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(more);
    };
    await shut(dialog => dialog.querySelector<HTMLButtonElement>("button.pd-sheet-close")!.click());
    await shut(dialog => dialog.dispatchEvent(new Event("cancel", { cancelable: true })));
    await shut(dialog => dialog.click());
    expect(modal).toHaveBeenCalledTimes(3);
    await openMore();
    expect(sheet()?.getAttribute("aria-labelledby")).toBe("pd-sheet-head");
    expect(host.querySelector("#pd-sheet-head")?.textContent).toBe("More");
    expect(host.querySelector("button.pd-sheet-close")?.textContent).toBe("Close");
  });
  it("gives a family with no children top links, not a bar, and a header with no child", async () => {
    await act(async () => root.render(createElement(ParentShell, { ...shellProps, kids: [] })));
    expect(host.querySelector(".pd-bar")).toBeNull();
    expect(host.querySelector(".pd-phone-head")?.classList.contains("pd-phone-head-empty")).toBe(true);
    expect(Array.from(host.querySelectorAll(".pd-top-links a")).map(a => a.textContent)).toEqual(["Plan and billing", "Settings", "Give feedback"]);
  });
});

function cssRules(css: string): { media: string | null; selector: string; body: string }[] {
  const out: { media: string | null; selector: string; body: string }[] = [];
  const read = (text: string, media: string | null) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf("{", i);
      if (open < 0) break;
      let depth = 1;
      let j = open + 1;
      while (j < text.length && depth > 0) { depth += text[j] === "{" ? 1 : text[j] === "}" ? -1 : 0; j++; }
      const head = text.slice(i, open).trim();
      const inner = text.slice(open + 1, j - 1);
      if (head.startsWith("@media")) read(inner, head.slice(6).trim());
      else if (!head.startsWith("@")) out.push({ media, selector: head, body: inner });
      i = j;
    }
  };
  read(css.replace(/\/\*[\s\S]*?\*\//g, ""), null);
  return out;
}
const frameCss = cssRules(readFileSync("src/components/parent-shell.css", "utf8"));
const phone = "(max-width: 899px)";
const declared = (selector: RegExp, media?: string | null) => frameCss.filter(r => selector.test(r.selector) && (media === undefined || r.media === media)).map(r => r.body);

describe("the frame's stylesheet", () => {
  it("hides the phone header and the phone's tab links on a laptop, where the sidebar holds those tabs", () => {
    expect(declared(/^\.pd-phone-head, \.pd-top-links$/, null).join(";")).toMatch(/display:\s*none/);
    expect(declared(/^\.pd-bar$/, null).join(";")).toMatch(/display:\s*none/);
    expect(declared(/^\.pd-side$/, phone).join(";")).toMatch(/display:\s*none/);
  });
  it("lets a long child name end in an ellipsis instead of widening the sidebar", () => {
    expect(declared(/^\.pd-kid-text b$/).join(";")).toMatch(/overflow:\s*hidden[^]*text-overflow:\s*ellipsis/);
    expect(declared(/^\.pd-kid-text$/).join(";")).toMatch(/min-width:\s*0/);
  });
  it("needs no :has() for the desk or the headers", () => {
    expect(frameCss.filter(r => /\.pd-desk|\.pd-phone-head|\.pd-side|\.pd-switch/.test(r.selector) && r.selector.includes(":has(")).map(r => r.selector)).toEqual([]);
  });
  it("keeps the goal card's light yellow and the phone note's tint out of the white-card restyle", () => {
    const white = frameCss.find(r => r.selector.includes(".rpt-call") && /background:\s*#fff/.test(r.body));
    expect(white?.selector).toContain(":not(.acct-goal, .acct-phone)");
    expect(frameCss.filter(r => /(?<!:not\()\.acct-goal|\.acct-phone/.test(r.selector.replace(/:not\([^)]*\)/g, "")) && /background/.test(r.body))).toEqual([]);
  });
  it("draws the desk button as a quiet outlined button with the control border token", () => {
    expect(declared(/^\.pd-desk$/).join(";")).toMatch(/border:\s*1px solid var\(--control-border\)/);
  });
  it("keeps every tap target in the phone bar and sheet at least 44px tall", () => {
    expect(declared(/^\.pd-bar a, \.pd-bar button$/, phone).join(";")).toMatch(/min-height:\s*56px/);
    expect(declared(/^\.pd-sheet \.pd-nav-item$/, phone).join(";")).toMatch(/min-height:\s*44px/);
  });
});

it("keeps the selected child and stage links when Feedback opens, with a feedback link on desktop and phone", async () => {
  await go("/account", "omar");
  const before = Array.from(host.querySelectorAll<HTMLAnchorElement>(".pd-bar a")).map(a => a.getAttribute("href"));
  await go("/account/feedback");
  expect(shownName()).toBe("omar");
  expect(Array.from(host.querySelectorAll<HTMLAnchorElement>(".pd-bar a")).map(a => a.getAttribute("href"))).toEqual(before);
  expect(host.querySelector('.pd-side a[href^="/account/feedback?"][aria-current="page"]')).not.toBeNull();
  expect(host.querySelector(".pd-bar button.is-current")).not.toBeNull();
  expect(await deskChild()).toBe("omar");
  expect(host.querySelector('.pd-sheet a[href^="/account/feedback?"][aria-current="page"]')).not.toBeNull();
});

it("keeps Workbooks, a book's page and the owned child in the address, switch links and cookie, with no Schedule tab (#1031)", async () => {
  kids.forEach(k => k.tabs.push("workbooks"));
  try {
    await go("/account/workbooks/omar/book/b1", "omar");
    expect(shownName()).toBe("omar");
    expect(savedCookies.at(-1)).toContain("omar");
    expect(host.querySelector('.pd-side a[href="/account/workbooks/omar"][aria-current="page"]')).not.toBeNull();
    expect(host.querySelector('.pd-side a[href^="/account/schedule"]')).toBeNull();
    expect(host.querySelector('.pd-switch-list a[href="/account?child=asha"]')).not.toBeNull();
  } finally { kids.forEach(k => { k.tabs = k.tabs.filter(t => t !== "workbooks"); }); }
});

it("names every Parent App class so no site-wide stylesheet already styles it", () => {
  const classes = (file: string) => new Set(readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").match(/\.-?[a-z][\w-]*/gi)?.map(c => c.slice(1)) ?? []);
  const site = new Set([...classes("src/ds/styles/base.css"), ...classes("src/ds/styles/warm.css"), ...classes("src/ds/styles/support.css")]);
  for (const file of ["src/components/parent-shell.css", "src/components/parent-ui.css", "src/components/parent-home.css"]) {
    expect([...classes(file)].filter(c => /^p[dh]-|^ph$/.test(c) && site.has(c)), file).toEqual([]);
  }
});

it("hides every bar of the parent shell while the scan screen takes photos, so nothing covers Done", async () => {
  await go("/account/scan");
  const rule = /html\.scan-capturing :is\((.+)\) \{ display: none/.exec(readFileSync("src/components/scan-pages.css", "utf8"))![1];
  const bars = [...host.querySelector(".pd-shell")!.children, ...host.querySelector(".pd-main")!.children].filter(e => !e.matches(".pd-main"));
  expect(bars.map(e => e.classList[0])).toContain("pd-phone-head");
  for (const bar of bars) expect([...bar.classList].some(c => rule.split(", ").includes(`.${c}`)), bar.className).toBe(true);
  expect(rule.split(", ")).toContain(".pd-topbar");
});
