import Link from "next/link";
import { ReferralCard } from "@/components/referral-card";
import type { ReactNode } from "react";
import { SignOut } from "@/components/account";
import { AddChild } from "@/components/account-add-child";
import { FamilyDelete } from "@/components/family-delete";
import { SupportPage } from "@/components/support-page";
import { ParentMobileSettings } from "@/components/parent-mobile";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import type { Region } from "@/lib/assessment-v2-attempt/regions";

function CardNote({ card, retryCard }: { card: unknown; retryCard?: string | null }) {
  if (card === "updated") return <p role="status" className="acct-alert">Your new card is saved. We use it for your plan&apos;s next charge.</p>;
  if (card === "unchanged") return <p role="status" className="acct-alert">Your card did not change.</p>;
  if (card === "unconfirmed") return <p role="status" className="acct-alert">We could not confirm your card update. {retryCard ? <a href={retryCard}>Try again</a> : "Try again"} in a few minutes, or email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</p>;
  if (card === "failed") return <p role="alert" className="acct-alert">We could not update your card. Try again, or email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</p>;
  return null;
}

export function ParentAccountSettings({ card, retryCard, billing, details, hasCard, region, snapshot, note, mobile }: {
  card: unknown; retryCard?: string | null; billing: ReactNode; details: ReactNode; hasCard: boolean; region: Region | null; snapshot: string; note?: ReactNode; mobile: string | null;
}) {
  return (
    <SupportPage label="Your account" title="Account">
      {note}
      <CardNote card={card} retryCard={retryCard} />
      {billing}
      <ReferralCard className="acct-referral" />
      <h2>Settings</h2>
      <ul className="pd-links">
        {hasCard && <li><Link href="/account/plan">Manage or cancel plan</Link></li>}
        <li><Link href="/account/password">Add or change your password</Link></li>
        <li><Link href="/account/pin">Set or change your PIN</Link></li>
        <li><Link href="/account/maya-notice">Maya notice</Link></li>
      </ul>
      <ParentMobileSettings initial={mobile} />
      {details}
      <AddChild region={region} snapshot={snapshot} accountTab />
      <p className="small acct-out">Signed in. <SignOut /></p>
      <FamilyDelete />
    </SupportPage>
  );
}
