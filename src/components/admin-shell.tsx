"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, Suspense, use, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { ADMIN_NAV, ADMIN_NAV_ITEMS, adminFolderOf, adminSectionForPath, isFolder, type AdminArea, type AdminBadges, type AdminNavFolder, type AdminNavItem, type AdminNavKey } from "@/lib/admin-nav";
import { flushSync } from "react-dom";
import { testsCookie } from "@/lib/admin-test-families";

type Tone = AdminArea | "home" | "fix";

const AREA_ICON: Record<Tone, string> = {
  home: '<path fill-rule="evenodd" d="M12 2.8 3.5 9.6v8.9A2.5 2.5 0 0 0 6 21h12a2.5 2.5 0 0 0 2.5-2.5V9.6zM9.5 15.5h5a1 1 0 0 1 0 2h-5a1 1 0 0 1 0-2z"/>',
  fix: '<circle class="l" cx="12" cy="12" r="10"/><path class="s" d="M5.5 12.5h3l2-4.5 3 8 2-3.5h3"/>',
  families: '<circle class="l" cx="17" cy="9" r="3.2"/><path class="l" d="M14.5 20H22c0-4-2-6.5-5-6.5-1.2 0-2.2.4-3 1.1z"/><circle cx="9" cy="7.5" r="4"/><path d="M2 20.5c0-4.5 2.8-7.5 7-7.5s7 3 7 7.5z"/>',
  assessment: '<rect class="l" x="4" y="3.5" width="16" height="18" rx="3"/><rect x="8" y="2" width="8" height="4.5" rx="1.5"/><path class="s" d="m8.5 13.5 2.5 2.5 4.5-5"/>',
  workbooks: '<path class="l" d="M2.5 5.5c3.5-1.3 6.5-1 8.7.6v14c-2.2-1.6-5.2-1.9-8.7-.6z"/><path d="M21.5 5.5c-3.5-1.3-6.5-1-8.7.6v14c2.2-1.6 5.2-1.9 8.7-.6z"/>',
  maya: '<path class="l" d="M6 3.5h12A3.5 3.5 0 0 1 21.5 7v7a3.5 3.5 0 0 1-3.5 3.5h-5.5L7 21.5v-4H6A3.5 3.5 0 0 1 2.5 14V7A3.5 3.5 0 0 1 6 3.5z"/><path class="s" d="M8.5 8.5v.01M15.5 8.5v.01M8.5 12c2 2 5 2 7 0"/>',
  marketing: '<path class="l" d="M9 8 18 3.5v15L9 14z"/><path d="M5.5 7.5H10v7H5.5a3.5 3.5 0 0 1 0-7z"/><path d="M6.5 15.5h3.3l1.2 5H8z"/><path class="s" d="M21 9.5v3"/>',
  quality: '<path class="l" d="M12 2 3.5 5.2V12c0 5 3.6 9 8.5 10 4.9-1 8.5-5 8.5-10V5.2z"/><path class="s" d="m8.5 12 2.5 2.5 4.5-5"/>',
  tools: '<rect class="l" x="2.5" y="5.5" width="19" height="4" rx="2"/><rect class="l" x="2.5" y="14.5" width="19" height="4" rx="2"/><circle cx="15.5" cy="7.5" r="3.7"/><circle cx="8.5" cy="16.5" r="3.7"/>',
};
const AreaIcon = ({ tone }: { tone: Tone }) =>
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="adm-area-icon" dangerouslySetInnerHTML={{ __html: AREA_ICON[tone] }} />;

const ICON = {
  chev: '<path d="m9 6 6 6-6 6"/>',
  side: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/>',
};
const Icon = ({ name, className }: { name: keyof typeof ICON; className?: string }) =>
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className} dangerouslySetInnerHTML={{ __html: ICON[name] }} />;

const STORE = "adm-nav:";
function readStore<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(STORE + key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}
function writeStore(key: string, value: unknown) {
  try {
    localStorage.setItem(STORE + key, JSON.stringify(value));
  } catch {
  }
}

const PHONE = "(max-width: 859.98px)";

function Badge({ badges, item }: { badges: Promise<AdminBadges>; item: AdminNavKey }) {
  const b = use(badges)[item];
  if (!b) return null;
  return <>
    <span className={`adm-badge${b.hot ? " is-hot" : ""}`} aria-hidden="true">{b.text}</span>
    <span className="adm-sr">, {b.label}</span>
    {b.hot && <span className="adm-dot" aria-hidden="true" />}
  </>;
}

function FolderDot({ badges, folder }: { badges: Promise<AdminBadges>; folder: AdminNavFolder }) {
  const all = use(badges);
  const waiting = folder.items.flatMap((i) => all[i.key] ?? []);
  if (!waiting.length) return null;
  return <>
    <span className="adm-dot" aria-hidden="true" />
    <span className="adm-sr">, {waiting.map((b) => b.label).join(", ")}</span>
  </>;
}

function NavLink({ item, current, badges, tone, label }: {
  item: AdminNavItem; current: AdminNavKey | null; badges: Promise<AdminBadges>; tone?: Tone; label?: string;
}) {
  return (
    <Link className={`adm-nav-item ${tone ? "adm-area" : "adm-leaf"}`} data-tone={tone} href={item.href} prefetch={false} title={label ?? item.label}
      aria-current={item.key === current ? "page" : undefined}>
      {tone && <AreaIcon tone={tone} />}
      <span className="adm-label">{label ?? item.label}</span>
      <Suspense fallback={null}><Badge badges={badges} item={item.key} /></Suspense>
    </Link>
  );
}

function TestsSwitch({ on }: { on: boolean }) {
  const router = useRouter();
  const [checked, setChecked] = useState(on);
  const [pending, start] = useTransition();
  const [seen, setSeen] = useState(on);
  if (seen !== on) {
    setSeen(on);
    setChecked(on);
  }
  return (
    <label className="adm-switch" title="Show test families">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        aria-checked={checked}
        aria-busy={pending || undefined}
        onChange={(e) => {
          const next = e.currentTarget.checked;
          setChecked(next);
          document.cookie = testsCookie(next, location.protocol === "https:");
          const url = new URL(location.href);
          if (url.searchParams.has("tests")) {
            url.searchParams.delete("tests");
            start(() => router.replace(`${url.pathname}${url.search}${url.hash}`));
          } else start(() => router.refresh());
        }}
      />
      <span className="adm-label">Show test families</span>
    </label>
  );
}

const TOP_TONE: Partial<Record<AdminNavKey, Tone>> = { home: "home", health: "fix" };

export function AdminShell({ email, showTests, badges, pending, children }: {
  email: string; showTests: boolean; badges: Promise<AdminBadges>; pending: ReactNode; children?: ReactNode;
}) {
  const pathname = usePathname();
  const current = adminSectionForPath(pathname);
  const currentFolder = current ? adminFolderOf(current) : null;
  const [min, setMin] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState(false);
  const [finding, setFinding] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const findButton = useRef<HTMLButtonElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const side = useRef<HTMLElement>(null);

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- the stored choices exist only in the browser */
    setMin(readStore<unknown>("min", false) === true);
    const stored = readStore<unknown>("open", {});
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      setPicked(Object.fromEntries(Object.entries(stored).filter((e): e is [string, boolean] => typeof e[1] === "boolean")));
    }
    /* eslint-enable react-hooks/set-state-in-effect */
    const query = window.matchMedia(PHONE);
    const change = () => setPhone(query.matches);
    change();
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);

  const [at, setAt] = useState(pathname);
  if (at !== pathname) {
    setAt(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    side.current?.querySelector<HTMLElement>("a, button, input")?.focus();
    const close = () => {
      setOpen(false);
      menuButton.current?.focus();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const onDown = (e: PointerEvent) => { if (!side.current?.contains(e.target as Node) && !menuButton.current?.contains(e.target as Node)) close(); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  const rail = min && !phone;
  const isOpen = (folder: string) => picked[folder] ?? folder === currentFolder;
  const setMinStored = (next: boolean) => {
    writeStore("min", next);
    setMin(next);
  };
  const pickFolder = (folder: string, next: boolean) => {
    setPicked((p) => {
      const out = { ...p, [folder]: next };
      writeStore("open", out);
      return out;
    });
  };
  const currentLabel = ADMIN_NAV_ITEMS.find((i) => i.key === current)?.label ?? "Admin";

  return (
    <div className={`adm-shell${rail ? " is-min" : ""}${open ? " is-open" : ""}`}>
      <aside className="adm-side" id="adm-side" ref={side} aria-label="Admin menu" inert={phone && !open}>
        <div className="adm-side-top">
          <Link className="adm-brand" href="/admin" prefetch={false} aria-label="Unica Learning admin home">Unica Learning<b aria-hidden="true" /></Link>
          <button type="button" className="adm-tool adm-find-toggle" ref={findButton} onClick={() => {
              flushSync(() => setFinding(!finding));
              if (!finding) findInput.current?.focus();
            }} aria-expanded={finding}
            aria-controls="adm-find" aria-label="Find a family or child" title="Find a family or child">
            <Icon name="search" />
          </button>
          <button type="button" className="adm-tool adm-collapse" onClick={() => setMinStored(!min)} aria-expanded={!rail} aria-controls="adm-side"
            aria-label={rail ? "Open the sidebar" : "Close the sidebar"} title={rail ? "Open the sidebar" : "Close the sidebar"}>
            <Icon name="side" />
          </button>
        </div>
        <form className="adm-find" id="adm-find" role="search" action="/admin/parents" method="get" hidden={!finding}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            setFinding(false);
            findButton.current?.focus();
          }}>
          <Icon name="search" />
          <input ref={findInput} type="search" name="q" placeholder="Find a family or child" aria-label="Find a family or child" autoComplete="off" />
        </form>
        <nav className="adm-nav" aria-label="Admin">
          {ADMIN_NAV.map((e) => {
            if (!isFolder(e)) return <NavLink key={e.key} item={e} current={current} badges={badges} tone={TOP_TONE[e.key]} />;
            const heading = e.heading ? <p className="adm-heading">{e.heading}</p> : null;
            if (e.items.length === 1) {
              return <Fragment key={e.folder}>{heading}<NavLink item={e.items[0]} current={current} badges={badges} tone={e.area} label={e.folder} /></Fragment>;
            }
            const shown = isOpen(e.folder);
            const here = e.folder === currentFolder && (!shown || rail);
            const id = `adm-folder-${e.area}`;
            return (
              <Fragment key={e.folder}>
                {heading}
                <div className={`adm-folder${shown ? " is-open" : ""}`} data-tone={e.area}>
                  <button type="button" className="adm-nav-item adm-area adm-folder-head" aria-expanded={shown && !rail} aria-controls={id} title={e.folder}
                    aria-current={here ? "location" : undefined}
                    onClick={() => {
                      if (rail) {
                        setMinStored(false);
                        pickFolder(e.folder, true);
                      } else pickFolder(e.folder, !shown);
                    }}>
                    <AreaIcon tone={e.area} />
                    <span className="adm-label">{e.folder}</span>
                    <Suspense fallback={null}><FolderDot badges={badges} folder={e} /></Suspense>
                    <Icon name="chev" className="adm-chev" />
                  </button>
                  <div className="adm-folder-items" id={id}>
                    {e.items.map((item) => <NavLink key={item.key} item={item} current={current} badges={badges} />)}
                  </div>
                </div>
              </Fragment>
            );
          })}
        </nav>
        <div className="adm-side-foot">
          <TestsSwitch on={showTests} />
          <div className="adm-who" title={email}>
            <span className="adm-avatar" aria-hidden="true">{email.slice(0, 1).toUpperCase()}</span>
            <span className="adm-label">{email}</span>
          </div>
        </div>
      </aside>
      <div className="adm-page">
        <div className="adm-topbar">
          <button type="button" ref={menuButton} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="adm-side" aria-label={open ? "Close the menu" : "Open the menu"}>
            <Icon name="menu" />
          </button>
          <b>{currentLabel}</b>
        </div>
        {pending}
        {children}
      </div>
    </div>
  );
}

export function AdminEyebrow() {
  const current = adminSectionForPath(usePathname());
  const folder = current ? adminFolderOf(current) : null;
  return <p className="eyebrow adm-eyebrow">{folder ?? "Admin"}</p>;
}
