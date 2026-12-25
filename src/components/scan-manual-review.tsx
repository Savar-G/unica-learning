"use client";

import Image from "next/image";
import { useState } from "react";
import { SCAN_MANUAL_REVIEW_COPY as COPY, UNMATCHED_SCAN_REVIEW_COPY as UNMATCHED, type ScanReviewOffer } from "@/lib/scan-manual-review-copy";

type ReviewActions = {
  refresh: () => Promise<unknown>;
  getViewVersion: () => number;
};

function ReviewOffer({ offer, inCard = false, refresh, getViewVersion }: { offer: ScanReviewOffer; inCard?: boolean } & ReviewActions) {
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
      await refresh().catch(() => {});
    } catch {
      setError(action === "request" ? COPY.failed : COPY.deleteFailed);
    } finally {
      setBusy(false);
    }
  }

  if (inCard && !received) return <div className="scan-need-team">
    <p>{COPY.orSend}</p>
    <button type="button" className="btn ghost" disabled={busy} onClick={() => void change("request")}>{COPY.send}</button>
    {error && <p role="alert">{error}</p>}
  </div>;

  return <section className="scan-need">
    {offer.page_number === null && <Image unoptimized src={`/api/account/scans/${offer.photo_id}/team-review`} alt={UNMATCHED.photo} width={160} height={120} style={{ objectFit: "contain" }} />}
    <p role={received ? "status" : undefined}>{message.replace("{page}", String(offer.page_number))}</p>
    <div className="scan-check-actions">
      {!received && <button type="button" className="btn" disabled={busy} onClick={() => void change("request")}>{COPY.send}</button>}
      <button type="button" className="btn ghost" disabled={busy} onClick={() => void change("delete")}>{COPY.delete}</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function ScanManualReview({ offers, ...actions }: { offers: readonly ScanReviewOffer[]; inCard?: boolean } & ReviewActions) {
  return offers.map((offer) => <ReviewOffer key={offer.photo_id} offer={offer} {...actions} />);
}
