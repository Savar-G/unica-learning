import Link from "next/link";
import { redirect } from "next/navigation";
import { pageMetadata } from "@/lib/metadata";
import { familyZone, formatInZone, oldestChildRegion } from "@/lib/family-time";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { knownNotice, noticeShown } from "@/lib/maya-notice-archive";
import { MAYA_NOTICE_VERSION, mayaNotice, type NoticeAcceptance } from "@/lib/maya-notice";
import { memoryAvailable } from "@/lib/maya-memory-settings";
import { familyPlanAccess } from "@/lib/plan-access";
import { notesPath } from "@/lib/parent-maya-notes";
import { noticeStore } from "@/lib/maya-notice-store";
import { noticeHref } from "@/lib/plan-agreement";
import { cardsWaitingForNotice } from "@/lib/plan-agreement-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { SupportPage } from "@/components/support-page";
import { isUuid } from "@/lib/workbook-content";

export const metadata = pageMetadata({
  path: "/account/maya-notice",
  title: "Before your child uses Maya",
  description: "What a chat with Maya does, what we keep, and what we need from a parent.",
  index: false,
});

const NoticeText = ({ parts }: { parts: ReturnType<typeof noticeShown>["text"] }) => parts.map((part) => (
  <section key={part.title}>
    <h2>{part.title}</h2>
    <p>{part.text}</p>
  </section>
));

async function planWaitsForNotice(parent: string): Promise<boolean> {
  const db = adminClient();
  if (!db) return true;
  return cardsWaitingForNotice(db, parent).then((cards) => cards.size > 0, (e) => {
    console.error("[maya notice] plans waiting not read", e instanceof Error ? e.message : "unknown");
    return true;
  });
}

export default async function MayaNotice({ searchParams }: PageProps<"/account/maya-notice">) {
  const db = await sessionClient();
  const parent = await parentId(db);
  const { child, w, p, from, sheetHelp, saved, changed, error, version } = await searchParams;
  const asked = knownNotice(version);
  if (!parent) redirect(`/sign-in?next=${encodeURIComponent(asked ? noticeHref(asked) : "/account/maya-notice")}`);
  const shown = noticeShown(version);
  const going = {
    ...(isUuid(child) ? { child } : {}),
    ...(isUuid(sheetHelp) ? { sheetHelp } : {}),
    ...(isUuid(w) ? { w } : {}),
    ...(typeof p === "string" && /^\d{1,4}$/.test(p) ? { p } : {}),
    ...(from === "qr" ? { from: "qr" } : {}),
  };
  const fields = Object.entries(going).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />);

  let accepted: NoticeAcceptance | null = null;
  let readFailed = false;
  try {
    accepted = await mayaNotice(noticeStore(db)).acceptance(parent);
  } catch (e) {
    readFailed = true;
    console.error("[maya notice] load failed", e instanceof Error ? e.message : "unknown");
  }
  const carriedOver = accepted?.basis === "carried_over";
  const planWaits = carriedOver && await planWaitsForNotice(parent);
  const planOpen = carriedOver && (await familyPlanAccess({ parentId: parent })).open;
  const [{ data: family }, { data: kids }] = await Promise.all([
    db.from("parents").select("postal, time_zone").maybeSingle(),
    db.from("children").select("id, first_name, grade, created_at, province, country, subdivision").eq("parent_id", parent).order("created_at").order("id"),
  ]);
  const zone = familyZone({ timeZone: family?.time_zone, postal: family?.postal, ...oldestChildRegion(kids ?? []) });
  const memoryLinks = accepted && memoryAvailable(process.env.MAYA_MEMORY) && kids?.filter(kid => kid.grade >= 3).map(kid =>
    <p key={kid.id}><Link prefetch={false} href={`${notesPath(kid.id)}#memory-heading`}>Manage memory for {kid.first_name}</Link></p>);
  const openDesk = "child" in going && (
    <form method="post" action="/api/desk/open">
      {fields}
      <button type="submit" className="btn">Open the desk <span aria-hidden="true">→</span></button>
    </form>
  );

  if (saved === "1" && accepted && !carriedOver) {
    return (
      <SupportPage label="Your account" title="Thank you. We saved your answer.">
        <p className="lead">This does not open chat with Maya by itself. Chat with Maya opens when your family&apos;s plan starts. You can read this notice again from your account.</p>
        <div className="acct-notice-actions">
          {openDesk}
          <Link className={openDesk ? "btn ghost" : "btn"} href="/account">Back to your account</Link>
        </div>
        {memoryLinks}
      </SupportPage>
    );
  }

  if (shown.earlier) {
    const date = formatInZone(`${shown.version}T12:00:00Z`, "UTC", { year: "numeric", month: "long", day: "numeric" });
    return (
      <SupportPage label="Your account" title="How Maya works.">
        <p role="status" className="acct-alert">This is an earlier notice, from {date}. <Link href="/account/maya-notice">Read the current notice</Link>.</p>
        <NoticeText parts={shown.text} />
      </SupportPage>
    );
  }

  return (
    <SupportPage label="Your account" title={carriedOver ? "How Maya works." : "Before your child uses Maya."}>
      {error === "1" && <p role="alert" className="acct-alert">We could not save your answer. Try again in a moment.</p>}
      {changed === "1" && <p role="status" className="acct-alert">This notice changed. Please read it again.</p>}
      {readFailed && <p role="alert" className="acct-alert">We cannot check whether you agreed. You can still choose below, or try again in a moment.</p>}
      {accepted && !carriedOver && <p role="status" className="acct-alert acct-saved">You agreed on {formatInZone(Date.parse(accepted.acceptedAt), zone, { year: "numeric", month: "long", day: "numeric" })}{accepted.basis === "plan_start" && ", when you chose to start your plan"}.</p>}
      {carriedOver && <p role="status" className="acct-alert acct-saved">{planOpen ? "Maya is on because your family is on a plan." : "Maya is on only while your family is on a plan."} We did not change any child&apos;s memory setting. If you never agreed to Maya&apos;s memory, it is off until you turn it on. To turn Maya off, email <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>.</p>}
      <p className="lead">Maya is our AI Teaching Assistant. {carriedOver ? "This notice covers all your children." : <>A parent or guardian must read this and agree before a child&apos;s first chat. One agreement covers all your children.</>}</p>
      <NoticeText parts={shown.text} />
      <p className="small acct-notice-more">To turn Maya off later, email us. A chat already open can continue until it ends, at most 10 minutes. The <Link href="/privacy">privacy policy</Link> names the companies and explains how long we keep each record. See also the <Link href="/terms">terms</Link>.</p>
      {memoryLinks}
      {!accepted || planWaits ? (
        <div className="acct-notice-actions">
          <form method="post" action="/api/account/maya-notice">
            {fields}
            <input type="hidden" name="version" value={MAYA_NOTICE_VERSION} />
            <input type="hidden" name="parent" value={parent} />
            <button type="submit" className="btn">I agree</button>
          </form>
          {"child" in going ? (
            <form method="post" action="/api/desk/open">
              {fields}
              <input type="hidden" name="maya" value="later" />
              <button type="submit" className="btn ghost">Open the desk without Maya</button>
            </form>
          ) : <Link className="btn ghost" href="/account">Not now</Link>}
        </div>
      ) : (
        <div className="acct-notice-actions">
          {openDesk}
          <Link className={openDesk ? "btn ghost" : "btn"} href="/account">Back to your account</Link>
        </div>
      )}
    </SupportPage>
  );
}
