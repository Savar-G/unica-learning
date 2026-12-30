import { describe, expect, it } from "vitest";
import type { ChildTab } from "@/lib/child-stage";
import { notesPath } from "@/lib/parent-maya-notes";
import { safeNext } from "@/lib/sign-in-link";
import { reportPath } from "@/lib/report-view";
import type { ChildView } from "@/lib/parent-view";
import { activeTab, addressChild, childDetail, lastChildCookie, navGroups, overviewDesk, phoneLabel, phoneNav, pickChild, progressPath, signInPath, tabLinks, workbooksPath, type NavTab, type TabLink } from "@/lib/parent-shell";
import { vi } from "vitest";

vi.mock("server-only", () => ({}));

const child = (id: string, over: Partial<ChildView> = {}): ChildView => ({
  id, firstName: id, schoolGrade: 3, stage: "no_test", opensOn: "start_test", tabs: ["assessment", "account"], readOnly: false, currentWorkbook: null, reportIds: [], finishedTests: [], ...over,
});
const leah = child("leah", { reportIds: ["r2", "r1"] });
const omar = child("omar");
const tabsOf = (links: TabLink[]) => links.map((l) => l.tab);

describe("the last child viewed", () => {
  it("opens on the last child viewed", () => {
    expect(pickChild([leah, omar], null, "omar")?.id).toBe("omar");
  });
  it("lets the address win over the remembered child", () => {
    expect(pickChild([leah, omar], "leah", "omar")?.id).toBe("leah");
  });
  it.each([[null, null], ["another-family", null], [null, "another-family"], ["another-family", "also-not-ours"]])("ignores an id that is not this family's and opens on the oldest child: %s, %s", (url, remembered) => {
    expect(pickChild([leah, omar], url, remembered)?.id).toBe("leah");
  });
  it("has no child for a family with no children", () => {
    expect(pickChild([], "leah", "leah")).toBeNull();
  });
  it("finds the child in the address of each child's page", () => {
    expect(addressChild("/account", "omar", [leah, omar])).toBe("omar");
    expect(addressChild("/account/notes/omar", null, [leah, omar])).toBe("omar");
    expect(addressChild("/account/notes/omar/call-1", null, [leah, omar])).toBe("omar");
    expect(addressChild("/account/learning/omar", null, [leah, omar])).toBe("omar");
    expect(addressChild("/account/workbooks/omar", null, [leah, omar])).toBe("omar");
    expect(addressChild("/account/report/r1", null, [leah, omar])).toBe("leah");
    expect(addressChild("/account/report/unknown", null, [leah, omar])).toBeNull();
    expect(addressChild("/account/report/attempt-1", null, [leah, child("omar", { attemptIds: ["attempt-1"] })])).toBe("omar");
    expect(addressChild("/account/scan", "omar", [leah, omar])).toBe("omar");
    expect(addressChild("/account/scan", null, [leah, omar])).toBeNull();
    expect(addressChild("/account/plan", "omar", [leah, omar])).toBeNull();
  });
  it("keeps the remembered child only as an id, for the account pages", () => {
    const cookie = lastChildCookie("omar", true);
    expect(cookie).toContain("=omar;");
    expect(cookie).toContain("Path=/account");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Secure");
    expect(lastChildCookie("omar", false)).not.toContain("Secure");
  });
});

describe("tabs by stage", () => {
  it("links each pre-trial tab to a page that exists", () => {
    const links = tabLinks(leah);
    expect(tabsOf(links)).toEqual(["assessment", "plan", "settings"]);
    expect(links[0].href).toBe(reportPath("r2"));
    expect(links[1].href).toBe("/account/plan");
    expect(links[2].href).toBe("/account/settings");
  });
  it("sends Assessment to the child's own home before the first report", () => {
    expect(tabLinks(omar)[0].href).toBe("/account?child=omar");
  });
  it("links every tab the stage and its switches give", () => {
    const all: ChildTab[] = ["overview", "progress", "workbooks", "scan_pages", "maya", "assessment", "account"];
    const links = tabLinks(child("leah", { tabs: all }));
    expect(tabsOf(links)).toEqual(["overview", "workbooks", "scan_pages", "progress", "maya", "assessment", "plan", "settings"]);
    expect(links.map((l) => l.label)).toEqual(["Home", "Workbooks", "Scan pages", "Progress", "Maya notes", "Assessment", "Plan and billing", "Settings"]);
    expect(links.find((l) => l.tab === "maya")?.href).toBe(notesPath("leah"));
    expect(links.find((l) => l.tab === "scan_pages")?.href).toBe("/account/scan");
    expect(links.find((l) => l.tab === "overview")?.href).toBe("/account?child=leah");
  });
  it("links Progress to the child's own page only when the stage and the switch give the tab (#561)", () => {
    const links = tabLinks(child("leah", { stage: "active", opensOn: "overview", tabs: ["overview", "progress", "workbooks", "assessment", "account"] }));
    expect(links.find((l) => l.tab === "progress")).toEqual({ tab: "progress", label: "Progress", href: progressPath("leah") });
    expect(progressPath("a b")).toBe("/account/progress/a%20b");
    const off = tabLinks(child("leah", { stage: "active", opensOn: "overview", tabs: ["overview", "workbooks", "assessment", "account"] }));
    expect(tabsOf(off)).not.toContain("progress");
    expect(activeTab("/account/progress/leah", off)).toBeNull();
    expect(activeTab("/account/progress/leah", links)).toBe("progress");
    expect(addressChild("/account/progress/omar", null, [])).toBe("omar");
  });
  it("links Workbooks to the child's own Workbooks page when the stage gives the tab", () => {
    const links = tabLinks(child("leah", { stage: "first_book_coming", opensOn: "overview", tabs: ["overview", "workbooks", "assessment", "account"] }));
    expect(links.find((l) => l.tab === "workbooks")).toEqual({ tab: "workbooks", label: "Workbooks", href: workbooksPath("leah") });
    expect(workbooksPath("a b")).toBe("/account/workbooks/a%20b");
  });
  it("gives no Workbooks tab before the stage has one", () => {
    expect(tabsOf(tabLinks(leah))).not.toContain("workbooks");
  });
  it("gives a family with no children only Plan and billing and Settings", () => {
    expect(tabsOf(tabLinks(null))).toEqual(["plan", "settings"]);
  });
  it("names no tab Companion calls", () => {
    expect(tabLinks(child("leah", { tabs: ["maya"] }))[0].label).toBe("Maya notes");
  });
  it("groups the sidebar into Home, the child's learning and the family's pages", () => {
    const groups = navGroups(tabLinks(child("leah", { tabs: ["overview", "workbooks", "maya", "assessment", "account"] })));
    expect(groups.home?.tab).toBe("overview");
    expect(tabsOf(groups.learning)).toEqual(["workbooks", "maya", "assessment"]);
    expect(tabsOf(groups.family)).toEqual(["plan", "settings"]);
    expect(navGroups(tabLinks(leah)).home).toBeNull();
  });
  it("names the child's grade, with the region when there is one", () => {
    expect(childDetail({ schoolGrade: 3, region: "BC" })).toBe("Grade 3, BC");
    expect(childDetail({ schoolGrade: 3 })).toBe("Grade 3");
  });
});

describe("the current tab", () => {
  const full = tabLinks(child("leah", { tabs: ["overview", "workbooks", "scan_pages", "maya", "assessment", "account"] }));
  const pre = tabLinks(omar);
  it.each([
    ["/account", "overview"], ["/account/scan", "scan_pages"], ["/account/notes/leah", "maya"], ["/account/notes/leah/call", "maya"],
    ["/account/report/r1", "assessment"], ["/account/settings", "settings"], ["/account/plan", "plan"], ["/account/pin", "settings"], ["/account/password", "settings"], ["/account/referrals", "plan"], ["/account/learning/leah", "overview"],
    ["/account/workbooks/leah", "workbooks"],
  ] as const)("%s is %s", (path, tab) => {
    expect(activeTab(path, full)).toBe(tab);
  });
  it("shows Assessment on the home of a child with no Overview", () => {
    expect(activeTab("/account", pre)).toBe("assessment");
    expect(activeTab("/account/learning/omar", pre)).toBe("assessment");
  });
  it("marks no tab when the page's tab is not shown", () => {
    expect(activeTab("/account/notes/omar", pre)).toBeNull();
    expect(activeTab("/account/workbooks/omar", pre)).toBeNull();
  });
});

describe("the phone layout (frame P13)", () => {
  const links = (...tabs: NavTab[]): TabLink[] => tabs.map((tab) => ({ tab, label: tab, href: `/${tab}` }));
  it("has only top links when a child has none of the bar's tabs", () => {
    expect(phoneNav(links("assessment", "plan", "settings"))).toEqual({ kind: "top", links: links("assessment", "plan", "settings") });
    expect(phoneNav(links("plan", "settings")).kind).toBe("top");
  });
  it("puts Home, Workbooks, Scan and Progress in the bar and the rest in More", () => {
    const nav = phoneNav(links("overview", "workbooks", "scan_pages", "progress", "maya", "assessment", "plan", "settings"));
    expect(nav.kind).toBe("bar");
    if (nav.kind !== "bar") return;
    expect(tabsOf(nav.bar)).toEqual(["overview", "workbooks", "scan_pages", "progress"]);
    expect(tabsOf(nav.more)).toEqual(["maya", "assessment", "plan", "settings"]);
  });
  it("keeps a bar tab the stage does not give out of the bar", () => {
    const nav = phoneNav(links("overview", "workbooks", "assessment", "plan", "settings"));
    expect(nav).toEqual({ kind: "bar", bar: links("overview", "workbooks"), more: links("assessment", "plan", "settings") });
  });
  it("shortens Scan pages to Scan in the bar", () => {
    expect(phoneLabel({ tab: "scan_pages", label: "Scan pages", href: "/account/scan" })).toBe("Scan");
    expect(phoneLabel({ tab: "workbooks", label: "Workbooks", href: "/w" })).toBe("Workbooks");
  });
});

describe("the Assessment tab", () => {
  const href = (over: Partial<ChildView>) => tabLinks(child("leah", over)).find((l) => l.tab === "assessment")?.href;
  it("opens the newest report", () => {
    expect(href({ stage: "report_ready_bc", opensOn: "report_start_free_month", reportIds: ["r2", "r1"] })).toBe(reportPath("r2"));
  });
  it("opens the child's home while a new test is open, where the test continues", () => {
    expect(href({ stage: "test_running", opensOn: "continue_or_wait", reportIds: ["r1"] })).toBe("/account?child=leah");
  });
  it("opens the child's home with no test", () => {
    expect(href({})).toBe("/account?child=leah");
  });
});

describe("signInPath", () => {
  it("comes back to the child the address named", () => {
    const path = signInPath("c1&x=1");
    expect(path).toBe("/sign-in?next=%2Faccount%3Fchild%3Dc1%2526x%253D1");
    expect(safeNext(new URL(path, "https://unicalearning.com").searchParams.get("next"))).toBe("/account?child=c1%26x%3D1");
  });
  it("is plain sign-in with no child", () => {
    expect(signInPath(null)).toBe("/sign-in");
    expect(signInPath("")).toBe("/sign-in");
  });
});

describe("overviewDesk (#1024)", () => {
  it("is true only on the dashboard home, for a child whose page is not the test", () => {
    expect(overviewDesk("/account", child("a", { opensOn: "overview" }))).toBe(true);
    expect(overviewDesk("/account", child("a", { opensOn: "report_waitlist" }))).toBe(true);
    expect(overviewDesk("/account", child("a", { opensOn: "start_test" }))).toBe(false);
    expect(overviewDesk("/account", child("a", { opensOn: "continue_or_wait" }))).toBe(false);
    expect(overviewDesk("/account/settings", child("a", { opensOn: "overview" }))).toBe(false);
    expect(overviewDesk("/account/workbooks/a", child("a", { opensOn: "overview" }))).toBe(false);
    expect(overviewDesk("/account", null)).toBe(false);
  });
});
