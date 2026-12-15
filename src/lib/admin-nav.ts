// The admin sidebar (D-313, D-315): its folders and items, and which item each admin address highlights. Pure and
// free of imports, so the sidebar's client component and the tests share it. Every admin URL stays as it was; only the
// labels and the grouping changed (emails and the analytics filter link to the old addresses).

export type AdminNavKey =
  | "home" | "health" | "customer-activity" | "families" | "assessment" | "tests" | "placement-check" | "feedback" | "production" | "curriculum" | "bankcheck" | "delivery" | "marking" | "calls"
  | "traffic" | "flyers" | "emails" | "templates" | "skillmap" | "reviews" | "ai" | "preview" | "budget" | "export";

export interface AdminNavItem {
  key: AdminNavKey;
  label: string;
  href: string;
}

export interface AdminNavFolder {
  folder: string;
  items: AdminNavItem[];
}

export type AdminNavEntry = AdminNavItem | AdminNavFolder;

/** A count beside an item, only when something waits. `label` is read aloud; `hot`: it needs the team (orange). */
export interface AdminBadge { text: string; label: string; hot: boolean }
export type AdminBadges = Partial<Record<AdminNavKey, AdminBadge>>;

export const ADMIN_NAV: readonly AdminNavEntry[] = [
  { key: "home", label: "Home", href: "/admin" },
  { key: "health", label: "What to fix", href: "/admin/health" },
  { folder: "Families", items: [
    { key: "families", label: "Families", href: "/admin/parents" },
    { key: "customer-activity", label: "Customer activity", href: "/admin/customer-activity" },
    { key: "feedback", label: "Feedback", href: "/admin/feedback" },
  ] },
  // The placement test (2026-12-08): the new test's overview and placement check, then the old test's list.
  { folder: "Assessment", items: [
    { key: "assessment", label: "Overview", href: "/admin/assessment" },
    { key: "placement-check", label: "Placement check", href: "/admin/placement-check" },
    { key: "tests", label: "Old tests (v1)", href: "/admin/tests" },
  ] },
  { folder: "Workbooks", items: [
    { key: "production", label: "Production", href: "/admin/workbooks" },
    { key: "curriculum", label: "Curriculum", href: "/admin/curriculum" },
    { key: "bankcheck", label: "Bank check", href: "/admin/bank-check" },
    { key: "delivery", label: "Plans and delivery", href: "/admin/next-steps" },
    { key: "marking", label: "Marking", href: "/admin/scans" },
  ] },
  { folder: "Maya", items: [
    { key: "calls", label: "Calls", href: "/admin/maya" },
  ] },
  { folder: "Marketing", items: [
    { key: "traffic", label: "Traffic", href: "/admin/traffic" },
    { key: "flyers", label: "Flyers", href: "/admin/flyers" },
    { key: "emails", label: "Emails", href: "/admin/emails" },
  ] },
  { folder: "Quality", items: [
    { key: "templates", label: "Templates", href: "/admin/templates" },
    { key: "skillmap", label: "Skill map", href: "/admin/skill-map" },
    { key: "reviews", label: "AI reviews", href: "/admin/reviews" },
    { key: "ai", label: "AI usage", href: "/admin/ai" },
  ] },
  { folder: "Team tools", items: [
    { key: "preview", label: "Parent app preview", href: "/admin/dashboard" },
    { key: "budget", label: "Budget", href: "/admin/budget" },
    { key: "export", label: "Export", href: "/admin/export" },
  ] },
];

export const isFolder = (e: AdminNavEntry): e is AdminNavFolder => "folder" in e;

/** Every item, in sidebar order. */
export const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = ADMIN_NAV.flatMap((e) => (isFolder(e) ? e.items : [e]));

/**
 * The first path segment after /admin, and the item it belongs to. Pages that left the sidebar keep their address and
 * highlight the item they now live under: Activity under Home, Children and the chat list under Families, one old (v1) test,
 * its report and profile under Old tests (v1), scan pages under Marking.
 */
const SEGMENT: Record<string, AdminNavKey> = {
  activity: "home",
  health: "health",
  // UNI-360: card alerts are a list behind a "What to fix" measure.
  "card-alerts": "health",
  parents: "families",
  "customer-activity": "customer-activity",
  children: "families",
  "maya-chat": "families",
  assessment: "assessment",
  tests: "tests",
  assessments: "tests",
  reports: "tests",
  "placement-check": "placement-check",
  feedback: "feedback",
  workbooks: "production",
  curriculum: "curriculum",
  bank: "curriculum",
  "bank-check": "bankcheck",
  "next-steps": "delivery",
  scans: "marking",
  maya: "calls",
  traffic: "traffic",
  flyers: "flyers",
  emails: "emails",
  templates: "templates",
  "skill-map": "skillmap",
  reviews: "reviews",
  ai: "ai",
  dashboard: "preview",
  "parent-dashboard": "preview",
  budget: "budget",
  export: "export",
};

/** The sidebar item an admin address highlights, or null for an address outside the admin or one no item owns. */
export function adminSectionForPath(pathname: string | null | undefined): AdminNavKey | null {
  if (!pathname) return null;
  const parts = pathname.split("?")[0].split("#")[0].split("/").filter(Boolean);
  if (parts[0] !== "admin") return null;
  if (parts.length === 1) return "home";
  return Object.hasOwn(SEGMENT, parts[1]) ? SEGMENT[parts[1]] : null;
}

/** The folder that holds an item, or null for Home. */
export function adminFolderOf(key: AdminNavKey): string | null {
  for (const e of ADMIN_NAV) if (isFolder(e) && e.items.some((i) => i.key === key)) return e.folder;
  return null;
}
