import Link from "next/link";
import type { ReactNode } from "react";
import { SignOut } from "@/components/sign-out";
import { AddChild } from "@/components/account-add-child";
import { ChildDetailsUnavailable, ChildDetailsView, childFacts, type SettingsKid } from "@/components/account-child-details";
import { AccountFrame } from "@/components/account-frame";
import { FamilyDelete } from "@/components/family-delete";
import { ListRow, ListRows, ParentCard, QuietPanel } from "@/components/parent-ui";
import type { Region } from "@/lib/assessment-v2-attempt/regions";
import { PLAN_PATH } from "@/lib/parent-shell";

export function ParentAccountSettings({ kids, region, snapshot, email = null, hasCard = false, note }: {
  kids: SettingsKid[] | null; region: Region | null; snapshot: string; email?: string | null; hasCard?: boolean; note?: ReactNode;
}) {
  const children = kids ?? [];
  return (
    <AccountFrame title="Settings" className="acct-pg st-pg">
      {note}
      {kids === null && <ChildDetailsUnavailable />}
      <div className="st-top">
        {children.length > 0 && <div className="st-kids"><ChildDetailsView kids={children} snapshot={snapshot} /></div>}
        <ParentCard title="Sign-in and desk" labelledBy="st-sign-in" className="st-sign-in">
          <ListRows>
            <ListRow title="Password" meta="Add or change your password." href="/account/password" />
            <ListRow title="Desk PIN" meta="Set or change your PIN." href="/account/pin" />
            <ListRow title="Maya notice" meta={children.length === 1 ? `Read the Maya notice for ${children[0].first_name}.` : "Read the Maya notice."} href="/account/maya-notice" />
            <ListRow title="Signed in" meta={email ?? undefined} status={<SignOut />} />
          </ListRows>
        </ParentCard>
      </div>
      <ParentCard title="Children" labelledBy="st-children" className="st-children">
        {children.length > 0 && <ListRows>{children.map((kid) => <ListRow key={kid.id} title={kid.first_name} meta={childFacts(kid)} />)}</ListRows>}
        <div className="st-add"><AddChild region={region} snapshot={snapshot} accountTab /></div>
      </ParentCard>
      <QuietPanel className="st-delete">
        <h2>Delete</h2>
        {children.map((kid) => <FamilyDelete key={kid.id} child={{ id: kid.id, name: kid.first_name }} />)}
        <FamilyDelete />
      </QuietPanel>
      {hasCard && <p className="small acct-out st-out"><Link href={PLAN_PATH}>Manage or cancel plan</Link></p>}
    </AccountFrame>
  );
}
