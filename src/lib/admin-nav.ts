export type AdminNavKey =
  | "home" | "health" | "customer-activity" | "families" | "assessment" | "tests" | "placement-check" | "feedback" | "production" | "curriculum" | "bankcheck" | "delivery" | "marking" | "calls"
  | "traffic" | "acquisition" | "flyers" | "emails" | "templates" | "skillmap" | "reviews" | "ai" | "preview" | "budget" | "export";

export interface AdminNavItem {
  key: AdminNavKey;
  label: string;
  href: string;
}

export type AdminArea = "families" | "assessment" | "workbooks" | "maya" | "marketing" | "quality" | "tools";

export interface AdminNavFolder {
  folder: string;
  area: AdminArea;
  heading?: string;
  items: AdminNavItem[];
}

export type AdminNavEntry = AdminNavItem | AdminNavFolder;

export interface AdminBadge { text: string; label: string; hot: boolean }
export type AdminBadges = Partial<Record<AdminNavKey, AdminBadge>>;

export const ADMIN_NAV: readonly AdminNavEntry[] = [
  { key: "home", label: "Home", href: "/admin" },
  { key: "health", label: "What to fix", href: "/admin/health" },
  { folder: "Families", area: "families", heading: "Every day", items: [
    { key: "families", label: "Families", href: "/admin/parents" },
    { key: "customer-activity", label: "Customer activity", href: "/admin/customer-activity" },
    { key: "feedback", label: "Feedback", href: "/admin/feedback" },
  ] },
  { folder: "Assessment", area: "assessment", items: [
    { key: "assessment", label: "Overview", href: "/admin/assessment" },
    { key: "placement-check", label: "Placement check", href: "/admin/placement-check" },
    { key: "tests", label: "Old tests (v1)", href: "/admin/tests" },
  ] },
  { folder: "Workbooks", area: "workbooks", items: [
    { key: "production", label: "Production", href: "/admin/workbooks" },
    { key: "curriculum", label: "Curriculum", href: "/admin/curriculum" },
    { key: "bankcheck", label: "Bank check", href: "/admin/bank-check" },
    { key: "delivery", label: "Plans and delivery", href: "/admin/next-steps" },
    { key: "marking", label: "Marking", href: "/admin/scans" },
  ] },
  { folder: "Maya", area: "maya", items: [
    { key: "calls", label: "Calls", href: "/admin/maya" },
  ] },
  { folder: "Marketing", area: "marketing", heading: "Behind the scenes", items: [
    { key: "traffic", label: "Traffic", href: "/admin/traffic" },
    { key: "acquisition", label: "Acquisition", href: "/admin/acquisition" },
    { key: "flyers", label: "Flyers", href: "/admin/flyers" },
    { key: "emails", label: "Emails", href: "/admin/emails" },
  ] },
  { folder: "Quality", area: "quality", items: [
    { key: "templates", label: "Templates", href: "/admin/templates" },
    { key: "skillmap", label: "Skill map", href: "/admin/skill-map" },
    { key: "reviews", label: "AI reviews", href: "/admin/reviews" },
    { key: "ai", label: "AI usage", href: "/admin/ai" },
  ] },
  { folder: "Team tools", area: "tools", items: [
    { key: "preview", label: "Parent app preview", href: "/admin/dashboard" },
    { key: "budget", label: "Budget", href: "/admin/budget" },
    { key: "export", label: "Export", href: "/admin/export" },
  ] },
];

export const isFolder = (e: AdminNavEntry): e is AdminNavFolder => "folder" in e;

export const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = ADMIN_NAV.flatMap((e) => (isFolder(e) ? e.items : [e]));

const SEGMENT: Record<string, AdminNavKey> = {
  activity: "home",
  health: "health",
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
  acquisition: "acquisition",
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

export function adminSectionForPath(pathname: string | null | undefined): AdminNavKey | null {
  if (!pathname) return null;
  const parts = pathname.split("?")[0].split("#")[0].split("/").filter(Boolean);
  if (parts[0] !== "admin") return null;
  if (parts.length === 1) return "home";
  return Object.hasOwn(SEGMENT, parts[1]) ? SEGMENT[parts[1]] : null;
}

export function adminFolderOf(key: AdminNavKey): string | null {
  for (const e of ADMIN_NAV) if (isFolder(e) && e.items.some((i) => i.key === key)) return e.folder;
  return null;
}
