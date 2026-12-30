"use client";

import Image from "next/image";
import { useState } from "react";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { SCAN_MANUAL_REVIEW_COPY as COPY, SCAN_TEAM_HELP_COPY as HELP, UNMATCHED_SCAN_REVIEW_COPY as UNMATCHED, type HelpPage, type ScanReviewOffer } from "@/lib/scan-manual-review-copy";

type ReviewActions = {
  refresh: () => Promise<unknown>;
  getViewVersion: () => number;
  onDone: (id: string, action: "request" | "delete") => void;
};

function ReviewOffer({ offer, inCard = false, refresh, getViewVersion, onDone }: { offer: ScanReviewOffer; inCard?: boolean } & ReviewActions) {
  const [local, setLocal] = useState<"received" | "deleted" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (local === "deleted") return null;
  const received = offer.requested || local === "received";
  const message = offer.page_number === null
    ? received ? UNMATCHED.received : UNMATCHED.offer
    : offer.placed ? COPY.placed : received ? COPY.received : COPY.offer;

  async function change(action: "request" | "delete") {
    const version = getViewVersion();
    setBusy(true);
    setError(null);
    try {
      const base = `/api/account/scans/${offer.photo_id}`;
      const response = await fetch(action === "request" ? `${base}/team-review` : base, {
        method: action === "request" ? "POST" : "DELETE",
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error("scan_review");
      if (version !== getViewVersion()) return;
      setLocal(action === "request" ? "received" : "deleted");
      onDone(offer.photo_id, action);
      await refresh().catch(() => {});
    } catch {
      setError(action === "request" ? COPY.failed : COPY.deleteFailed);
      if (version === getViewVersion()) await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  const photo = <Image unoptimized src={`/api/account/scans/${offer.photo_id}/team-review`} alt={UNMATCHED.photo} width={160} height={120} style={{ objectFit: "contain" }} />;
  const problem = error && <p role="alert">{error} <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</p>;

  if (inCard && !received) return <div className="scan-need-team">
    <p>{COPY.orSend}</p>
    {photo}
    <button type="button" className="btn ghost" disabled={busy} onClick={() => void change("request")}>{COPY.send}</button>
    <button type="button" className="scan-link" disabled={busy} onClick={() => void change("delete")}>{COPY.delete}</button>
    {problem}
  </div>;

  return <section className="scan-need">
    {offer.page_number === null && photo}
    <p role={received ? "status" : undefined}>{message.replace("{page}", String(offer.page_number))}</p>
    <div className="scan-check-actions">
      {!received && <button type="button" className="btn" disabled={busy} onClick={() => void change("request")}>{COPY.send}</button>}
      <button type="button" className="btn ghost" disabled={busy} onClick={() => void change("delete")}>{COPY.delete}</button>
    </div>
    {problem}
  </section>;
}

export function ScanTeamHelp({ id, page, received, onReceived }: { id: string; page: HelpPage | null; received: boolean; onReceived: (id: string) => void }) {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  async function ask() {
    setState("busy");
    try {
      const response = await fetch("/api/account/feedback", {
        method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({ requestId: id, childId: page?.childId ?? null, product: "marking", source: "/account/scan", text: HELP.message(page) }),
      });
      if (!response.ok) throw new Error("scan_team_help");
      setState("idle");
      onReceived(id);
    } catch { setState("failed"); }
  }
  if (received) return <p role="status">{HELP.received(page)}</p>;
  return <div className="scan-need-team">
    <p>{COPY.orSend}</p>
    <button type="button" className="btn ghost" disabled={state === "busy"} onClick={() => void ask()}>{HELP.ask}</button>
    <p className="small">{HELP.what}</p>
    {state === "failed" && <p role="alert">{HELP.failed} <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</p>}
  </div>;
}

export function ScanManualReview({ offers, ...actions }: { offers: readonly ScanReviewOffer[]; inCard?: boolean } & ReviewActions) {
  return offers.map((offer) => <ReviewOffer key={offer.photo_id} offer={offer} {...actions} />);
}
