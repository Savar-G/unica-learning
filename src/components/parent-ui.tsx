import Link from "next/link";
import type { ReactNode } from "react";
import { ParentIcon } from "@/components/parent-icons";
import "./parent-ui.css";

export type StatusTone = "attention" | "learning" | "good" | "neutral";

export interface PageParent {
  label: string;
  href: string;
}

export interface ParentPageProps {
  title: string;
  parent?: PageParent;
  actions?: ReactNode;
  phoneTitle?: boolean;
  className?: string;
  children: ReactNode;
}

export function ParentPage({ title, parent, actions, phoneTitle = true, className, children }: ParentPageProps) {
  return (
    <div className="pd-view">
      <header className={phoneTitle ? "pd-topbar" : "pd-topbar pd-topbar-sr"}>
        <div className="pd-topbar-title">
          {parent && <><Link className="pd-crumb" href={parent.href}>{parent.label}</Link><span className="pd-crumb-sep" aria-hidden="true">›</span></>}
          <h1>{title}</h1>
        </div>
        {(actions || parent) && (
          <div className="pd-topbar-acts">
            {actions}
            {parent && <Link className="btn ghost sm" href={parent.href}>Back to {parent.label}</Link>}
          </div>
        )}
      </header>
      <main id="main" className={className ? `pd-page ${className}` : "pd-page"}>
        {phoneTitle && (
          <div className="pd-phone-title">
            {parent && <Link className="pd-back" href={parent.href}><ParentIcon name="back" size={18} />{parent.label}</Link>}
            <h1>{title}</h1>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}

export interface CardAction {
  label: string;
  href: string;
}

export function ParentCard({ title, action, prefetch, className, children, labelledBy }: { title?: string; action?: CardAction | null; prefetch?: boolean; className?: string; children: ReactNode; labelledBy?: string }) {
  return (
    <section className={className ? `pd-box ${className}` : "pd-box"} aria-labelledby={title ? labelledBy : undefined}>
      {title && (
        <header className="pd-box-head">
          <h2 id={labelledBy}>{title}</h2>
          {action && <Link className="pd-box-action" href={action.href} prefetch={prefetch}>{action.label}</Link>}
        </header>
      )}
      <div className="pd-box-body">{children}</div>
    </section>
  );
}

export function QuietPanel({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={className ? `pd-quiet ${className}` : "pd-quiet"}>{children}</div>;
}

export type StatTone = "good" | "learning" | "attention" | "plain";

export interface StatText {
  label: string;
  value: string;
  unit?: string;
  note?: string;
}

export interface StatTileProps extends StatText {
  tone?: StatTone;
  phone?: Partial<StatText>;
  wide?: boolean;
}

function StatBody({ label, value, unit, note }: StatText) {
  return (
    <>
      <span className="pd-stat-label">{label}</span>
      <span className="pd-stat-value"><span className="pd-stat-n">{value}</span>{unit && <span className="pd-stat-unit">{unit}</span>}</span>
      {note && <span className="pd-stat-note"><i aria-hidden="true" />{note}</span>}
    </>
  );
}

export function StatTile({ tone = "plain", phone, wide = false, ...text }: StatTileProps) {
  return (
    <div className={wide ? "pd-stat pd-stat-wide" : "pd-stat"} data-tone={tone}>
      {phone ? (
        <>
          <span className="pd-stat-full"><StatBody {...text} /></span>
          <span className="pd-stat-phone"><StatBody {...text} {...phone} /></span>
        </>
      ) : <StatBody {...text} />}
    </div>
  );
}

export function StatTiles({ children }: { children: ReactNode }) {
  return <div className="pd-tiles">{children}</div>;
}

export type RowLead = "check" | "done" | "dot-attention" | "dot-learning" | "none";

export interface ListRowProps {
  title: ReactNode;
  meta?: ReactNode;
  lead?: RowLead;
  status?: ReactNode;
  href?: string;
  prefetch?: boolean;
  leadLabel?: string;
}

export function ListRow({ title, meta, lead = "none", status, href, prefetch, leadLabel }: ListRowProps) {
  const inner = (
    <>
      {lead !== "none" && <span className="pd-row-lead" aria-hidden={leadLabel ? undefined : true}>{lead === "done" && <ParentIcon name="check" size={14} />}{leadLabel && <span className="pd-vh">{leadLabel}</span>}</span>}
      <span className="pd-row-text"><span className="pd-row-title">{title}</span>{meta && <span className="pd-row-meta">{meta}</span>}</span>
      {status && <span className="pd-row-status">{status}</span>}
      {href && <ParentIcon name="chevron" size={16} className="pd-row-chev" />}
    </>
  );
  return href
    ? <Link className="pd-row" data-lead={lead} href={href} prefetch={prefetch}>{inner}</Link>
    : <div className="pd-row" data-lead={lead}>{inner}</div>;
}

export function ListRows({ children }: { children: ReactNode }) {
  return <div className="pd-rows">{children}</div>;
}

export function StatusTag({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return <span className="pd-tag" data-tone={tone}>{children}</span>;
}

export type BannerTone = "info" | "attention" | "ended";

export function Banner({ tone = "info", action, prefetch, children }: { tone?: BannerTone; action?: CardAction | null; prefetch?: boolean; children: ReactNode }) {
  return (
    <div className="pd-banner" data-tone={tone} role="status">
      <i aria-hidden="true" />
      <span className="pd-banner-text">{children}</span>
      {action && (action.href.startsWith("/")
        ? <Link className="pd-banner-action" href={action.href} prefetch={prefetch}>{action.label}</Link>
        : <a className="pd-banner-action" href={action.href}>{action.label}</a>)}
    </div>
  );
}
