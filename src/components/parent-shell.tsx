"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from "react";
import { ParentIcon } from "@/components/parent-icons";
import { SaveTimeZone } from "@/components/save-time-zone";
import type { ChildView } from "@/lib/parent-view";
import { ACCOUNT_PATH, activeTab, addressChild, childDetail, childSwitchPath, lastChildCookie, navGroups, phoneLabel, phoneNav, pickChild, tabLinks, type NavTab, type TabLink } from "@/lib/parent-shell";
import { SCAN_CHILD, SCAN_PATH } from "@/lib/scan-tab";
import { feedbackLink } from "@/lib/feedback";
import { BRAND } from "@/lib/site";
import "@/ds/styles/parent-type.css";
import "./parent-shell.css";

export const HELP_PATH = "/contact";
const AVATAR_TONES = ["sun", "sky", "leaf"] as const;

function rememberChild(childId: string) {
  document.cookie = lastChildCookie(childId, window.location.protocol === "https:");
}

const Wordmark = () => <Link className="logo" href="/" aria-label={`${BRAND} home`}>{BRAND}<b /></Link>;

export interface ShellParent {
  name: string;
  email: string;
}

interface ShellProps {
  kids: ChildView[];
  remembered: string | null;
  pinSet: boolean | null;
  timeZoneSaved: boolean;
  parent?: ShellParent | null;
  children: ReactNode;
}

export function ParentShell({ kids, remembered, pinSet, timeZoneSaved, parent = null, children }: ShellProps) {
  const pathname = usePathname();
  const queryChild = useSearchParams().get(pathname === SCAN_PATH ? SCAN_CHILD : "child");
  const [selected, setSelected] = useState(remembered);
  const child = pickChild(kids, addressChild(pathname, queryChild, kids), selected);
  if (child && child.id !== selected) setSelected(child.id);
  const links = tabLinks(child);
  const current = activeTab(pathname, links);
  const groups = navGroups(links);
  const nav = phoneNav(links);
  const childId = child?.id;
  const feedback = feedbackLink(pathname);
  const onFeedback = pathname === "/account/feedback";

  useEffect(() => {
    if (childId) rememberChild(childId);
  }, [childId]);

  return (
    <div className={`look-root pd-shell${nav.kind === "bar" ? " pd-has-bar" : ""}`} data-look="warm">
      {!timeZoneSaved && <SaveTimeZone />}
      <aside className="pd-side">
        <div className="pd-side-logo"><Wordmark /></div>
        {child && <ChildSwitcher child={child} kids={kids} variant="side" pathname={pathname} />}
        <nav className="pd-nav" aria-label="Your account">
          {groups.home && <NavItem link={groups.home} current={current} />}
          {groups.learning.length > 0 && <p className="pd-nav-head">{child ? `${child.firstName}'s learning` : "Learning"}</p>}
          {groups.learning.map((l) => <NavItem key={l.tab} link={l} current={current} />)}
          <p className="pd-nav-head">Your family</p>
          {groups.family.map((l) => <NavItem key={l.tab} link={l} current={current} />)}
        </nav>
        <div className="pd-side-foot">
          <Link className="pd-nav-item" href={HELP_PATH}><ParentIcon name="help" /><span>Help</span></Link>
          <Link className="pd-nav-item" href={feedback} prefetch={false} aria-current={onFeedback ? "page" : undefined}><ParentIcon name="feedback" /><span>Give feedback</span></Link>
          {parent && <ParentRow parent={parent} />}
        </div>
      </aside>
      <div className="pd-main">
        <header className={child ? "pd-phone-head" : "pd-phone-head pd-phone-head-empty"}>
          <Wordmark />
          {child && <ChildSwitcher child={child} kids={kids} variant="phone" pathname={pathname} />}
        </header>
        {nav.kind === "top" && (
          <nav className="pd-top-links" aria-label="Your account">
            {nav.links.map((l) => <Link key={l.tab} href={l.href} prefetch={false} aria-current={l.tab === current ? "page" : undefined}>{l.label}</Link>)}
            <Link href={feedback} prefetch={false} aria-current={onFeedback ? "page" : undefined}>Give feedback</Link>
          </nav>
        )}
        {children}
      </div>
      {nav.kind === "bar" && <BottomBar bar={nav.bar} more={nav.more} current={current} child={child} pinSet={pinSet} parent={parent} feedback={feedback} onFeedback={onFeedback} />}
    </div>
  );
}

function NavItem({ link, current, label, onClick, linkRef }: { link: TabLink; current: NavTab | null; label?: string; onClick?: () => void; linkRef?: Ref<HTMLAnchorElement> }) {
  return (
    <Link ref={linkRef} className="pd-nav-item" href={link.href} prefetch={false} aria-current={link.tab === current ? "page" : undefined} onClick={onClick}>
      <ParentIcon name={link.tab} /><span>{label ?? link.label}</span>
    </Link>
  );
}

function ParentRow({ parent }: { parent: ShellParent }) {
  return (
    <div className="pd-parent">
      <span className="pd-parent-av" aria-hidden="true">{parent.name.trim().slice(0, 1).toUpperCase()}</span>
      <span className="pd-parent-text"><b>{parent.name.split(" ")[0]}</b><span>{parent.email}</span></span>
    </div>
  );
}

const toneOf = (kids: readonly ChildView[], id: string) => AVATAR_TONES[Math.max(0, kids.findIndex((k) => k.id === id)) % AVATAR_TONES.length];

function Avatar({ kids, child }: { kids: readonly ChildView[]; child: ChildView }) {
  return <span className="pd-kid-av" data-tone={toneOf(kids, child.id)} aria-hidden="true">{child.firstName.slice(0, 1).toUpperCase()}</span>;
}

function ChildSwitcher({ child, kids, variant, pathname }: { child: ChildView; kids: ChildView[]; variant: "side" | "phone"; pathname: string }) {
  return (
    <details key={`${child.id}${pathname}`} className={`pd-switch pd-switch-${variant}`}>
      <summary className="pd-kid" aria-label={`${child.firstName}. Change child`}>
        <Avatar kids={kids} child={child} />
        <span className="pd-kid-text"><b>{child.firstName}</b>{variant === "side" && <span>{childDetail(child)}</span>}</span>
        <ParentIcon name="updown" size={16} className="pd-kid-chev" />
      </summary>
      <div className="pd-switch-pop">
        <p className="pd-switch-head">Your children</p>
        <ul className="pd-switch-list">
          {kids.map((k) => (
            <li key={k.id}>
              <Link href={childSwitchPath(k.id)} prefetch={false} aria-current={k.id === child.id ? "true" : undefined}>
                <Avatar kids={kids} child={k} />
                <span className="pd-kid-text"><b>{k.firstName}</b><span>{childDetail(k)}</span></span>
                {k.id === child.id && <ParentIcon name="check" size={18} className="pd-switch-check" />}
              </Link>
            </li>
          ))}
        </ul>
        <Link className="pd-switch-add" href={ACCOUNT_PATH} prefetch={false}><span className="pd-switch-plus" aria-hidden="true"><ParentIcon name="plus" size={16} /></span>Add a child</Link>
      </div>
    </details>
  );
}

function SheetDesk({ child, pinSet, onDone }: { child: ChildView | null; pinSet: boolean | null; onDone: () => void }) {
  if (!child?.currentWorkbook) return null;
  if (pinSet === false) return <Link className="pd-nav-item" href="/account/pin?desk=1" prefetch={false} onClick={onDone}><ParentIcon name="desk" /><span>Set your PIN</span></Link>;
  return (
    <form className="pd-sheet-form" method="post" action="/api/desk/open">
      <input type="hidden" name="child" value={child.id} />
      <button type="submit" className="pd-nav-item"><ParentIcon name="desk" /><span>Open {child.firstName}&apos;s desk</span></button>
    </form>
  );
}

interface BarProps {
  bar: TabLink[];
  more: TabLink[];
  current: NavTab | null;
  child: ChildView | null;
  pinSet: boolean | null;
  parent: ShellParent | null;
  feedback: string;
  onFeedback: boolean;
}

function BottomBar({ bar, more, current, child, pinSet, parent, feedback, onFeedback }: BarProps) {
  const [open, setOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const [shownOn, setShownOn] = useState(pathname);
  if (pathname !== shownOn) {
    setShownOn(pathname);
    setOpen(false);
  }
  const close = useCallback(() => setOpen(false), []);
  const moreCurrent = onFeedback || more.some((l) => l.tab === current);
  return (
    <>
      <nav className="pd-bar" aria-label="Your account">
        {bar.map((l) => (
          <Link key={l.tab} href={l.href} prefetch={false} aria-current={l.tab === current ? "page" : undefined}><ParentIcon name={l.tab} /><span>{phoneLabel(l)}</span></Link>
        ))}
        <button ref={moreButton} type="button" className={moreCurrent ? "is-current" : undefined} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
          <ParentIcon name="more" /><span>More</span>
        </button>
      </nav>
      {open && <MoreSheet more={more} current={current} child={child} pinSet={pinSet} parent={parent} feedback={feedback} onFeedback={onFeedback} returnTo={moreButton} onClose={close} />}
    </>
  );
}

function MoreSheet({ more, current, child, pinSet, parent, feedback, onFeedback, returnTo, onClose }: Omit<BarProps, "bar"> & { returnTo: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const firstLink = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    const button = returnTo.current;
    element.showModal();
    firstLink.current?.focus();
    const wide = window.matchMedia("(min-width: 900px)");
    const onWide = () => { if (wide.matches) onClose(); };
    wide.addEventListener("change", onWide);
    return () => {
      wide.removeEventListener("change", onWide);
      if (element.open) element.close();
      button?.focus();
    };
  }, [returnTo, onClose]);
  const { learning, family } = navGroups(more);
  return (
    <dialog ref={dialog} className="pd-sheet-dialog" aria-labelledby="pd-sheet-head"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="pd-sheet">
        <span className="pd-sheet-grab" aria-hidden="true" />
        <div className="pd-sheet-top">
          <p className="pd-sheet-head" id="pd-sheet-head">More</p>
          <button type="button" className="pd-sheet-close" onClick={onClose}>Close</button>
        </div>
        {learning.map((l, i) => <NavItem key={l.tab} link={l} current={current} onClick={onClose} linkRef={i === 0 ? firstLink : undefined} />)}
        {learning.length > 0 && <hr />}
        {family.map((l, i) => <NavItem key={l.tab} link={l} current={current} onClick={onClose} linkRef={learning.length === 0 && i === 0 ? firstLink : undefined} />)}
        <hr />
        <Link className="pd-nav-item" href={HELP_PATH} onClick={onClose}><ParentIcon name="help" /><span>Help</span></Link>
        <Link className="pd-nav-item" href={feedback} prefetch={false} aria-current={onFeedback ? "page" : undefined} onClick={onClose}><ParentIcon name="feedback" /><span>Give feedback</span></Link>
        <SheetDesk child={child} pinSet={pinSet} onDone={onClose} />
        {parent && <><hr /><ParentRow parent={parent} /></>}
      </div>
    </dialog>
  );
}
