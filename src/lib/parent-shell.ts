import { gradeLabel } from "@/lib/assessment/grades";
import type { ChildTab } from "@/lib/child-stage";
import type { ChildView } from "@/lib/parent-view";
import { SCAN_PATH } from "@/lib/scan-tab";

export const LAST_CHILD_COOKIE = "unica_last_child";

export function lastChildCookie(childId: string, secure: boolean): string {
  return `${LAST_CHILD_COOKIE}=${encodeURIComponent(childId)}; Path=/account; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export const ACCOUNT_PATH = "/account/settings";

export function cardUpdateReturn(session: unknown): string | null {
  return typeof session === "string" && /^cs_(?:test|live)_[A-Za-z0-9]+$/.test(session)
    ? `/api/account/card-update/return?session_id=${session}`
    : null;
}

export type CardNotice = "updated" | "unchanged" | "unconfirmed" | "failed";

export const childSwitchPath = (childId: string) => `/account?child=${encodeURIComponent(childId)}`;

export const signInPath = (childId: string | null) => (childId ? `/sign-in?next=${encodeURIComponent(childSwitchPath(childId))}` : "/sign-in");

export const workbooksPath = (childId: string) => `/account/workbooks/${encodeURIComponent(childId)}`;

export const workbooksDayPath = (childId: string, day: number) => `${workbooksPath(childId)}?day=${day}#day-${day}`;

export const workbookPath = (childId: string, bookId: string, day: number | null = null) =>
  `${workbooksPath(childId)}/book/${encodeURIComponent(bookId)}${day === null ? "" : `?day=${day}`}`;

export const progressPath = (childId: string) => `/account/progress/${encodeURIComponent(childId)}`;

export const PLAN_PATH = "/account/plan";

export type NavTab = Exclude<ChildTab, "account"> | "plan" | "settings";

const LABELS: Record<NavTab, string> = {
  overview: "Home",
  workbooks: "Workbooks",
  scan_pages: "Scan pages",
  progress: "Progress",
  maya: "Maya notes",
  assessment: "Assessment",
  plan: "Plan and billing",
  settings: "Settings",
};

const NAV_ORDER: readonly NavTab[] = ["overview", "workbooks", "scan_pages", "progress", "maya", "assessment", "plan", "settings"];

type ShellChild = Pick<ChildView, "id" | "tabs" | "reportIds" | "opensOn">;

const TAB_PAGE: Record<NavTab, (child: ShellChild) => string | null> = {
  overview: (c) => childSwitchPath(c.id),
  progress: (c) => progressPath(c.id),
  workbooks: (c) => workbooksPath(c.id),
  scan_pages: () => "/account/scan",
  maya: (c) => `/account/notes/${c.id}`,
  assessment: (c) => (c.reportIds[0] && c.opensOn !== "continue_or_wait" ? `/account/report/${c.reportIds[0]}` : childSwitchPath(c.id)),
  plan: () => PLAN_PATH,
  settings: () => ACCOUNT_PATH,
};

export interface TabLink {
  tab: NavTab;
  label: string;
  href: string;
}

const navTabs = (tabs: readonly ChildTab[]): Set<NavTab> =>
  new Set(tabs.flatMap((tab): NavTab[] => (tab === "account" ? ["plan", "settings"] : [tab])));

export function tabLinks(child: ShellChild | null): TabLink[] {
  const shown: ShellChild = child ?? { id: "", tabs: ["account"], reportIds: [], opensOn: "start_test" };
  const has = navTabs(shown.tabs);
  return NAV_ORDER.flatMap((tab) => {
    const href = has.has(tab) ? TAB_PAGE[tab](shown) : null;
    return href ? [{ tab, label: LABELS[tab], href }] : [];
  });
}

export interface NavGroups {
  home: TabLink | null;
  learning: TabLink[];
  family: TabLink[];
}

const FAMILY_TABS: readonly NavTab[] = ["plan", "settings"];

export function navGroups(links: readonly TabLink[]): NavGroups {
  return {
    home: links.find((l) => l.tab === "overview") ?? null,
    learning: links.filter((l) => l.tab !== "overview" && !FAMILY_TABS.includes(l.tab)),
    family: links.filter((l) => FAMILY_TABS.includes(l.tab)),
  };
}

export function addressChild(pathname: string, queryChild: string | null, children: readonly Pick<ChildView, "id" | "reportIds" | "attemptIds">[]): string | null {
  if (pathname === "/account" || pathname === SCAN_PATH) return queryChild;
  const [, , section, id] = pathname.split("/");
  if (section === "notes" || section === "learning" || section === "workbooks" || section === "progress") return id ?? null;
  if (section === "report") return children.find((c) => c.reportIds.includes(id) || c.attemptIds?.includes(id))?.id ?? null;
  return null;
}

export function pickChild<T extends { id: string }>(children: readonly T[], fromAddress: string | null, remembered: string | null): T | null {
  const find = (id: string | null) => children.find((c) => c.id === id);
  return find(fromAddress) ?? find(remembered) ?? children[0] ?? null;
}

export const overviewDesk = (pathname: string, child: Pick<ChildView, "opensOn"> | null): boolean =>
  pathname === "/account" && !!child && child.opensOn !== "start_test" && child.opensOn !== "continue_or_wait";

export function activeTab(pathname: string, links: readonly TabLink[]): NavTab | null {
  const has = (tab: NavTab) => links.some((l) => l.tab === tab);
  const section = pathname.split("/")[2];
  const home = has("overview") ? "overview" : "assessment";
  const tab: NavTab | null = !section || section === "learning" ? home
    : section === "report" ? "assessment"
    : section === "notes" ? "maya"
    : section === "workbooks" ? "workbooks"
    : section === "progress" ? "progress"
    : section === "scan" ? "scan_pages"
    : section === "plan" || section === "referrals" ? "plan"
    : section === "settings" || section === "pin" || section === "password" ? "settings"
    : null;
  return tab && has(tab) ? tab : null;
}

export type PhoneNav = { kind: "top"; links: TabLink[] } | { kind: "bar"; bar: TabLink[]; more: TabLink[] };

const BAR_TABS: readonly NavTab[] = ["overview", "workbooks", "scan_pages", "progress"];

export function phoneNav(links: readonly TabLink[]): PhoneNav {
  if (!links.some((l) => BAR_TABS.includes(l.tab))) return { kind: "top", links: [...links] };
  return {
    kind: "bar",
    bar: links.filter((l) => BAR_TABS.includes(l.tab)),
    more: links.filter((l) => !BAR_TABS.includes(l.tab)),
  };
}

export const phoneLabel = (link: TabLink): string => (link.tab === "scan_pages" ? "Scan" : link.label);

export const childDetail = (child: Pick<ChildView, "schoolGrade" | "region">): string =>
  child.region ? `${gradeLabel(child.schoolGrade)}, ${child.region}` : gradeLabel(child.schoolGrade);
