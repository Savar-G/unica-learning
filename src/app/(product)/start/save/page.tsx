import Link from "next/link";
import { notFound } from "next/navigation";
import { MAX_CHILDREN } from "@/lib/account";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { claimLinkPage, LINK_PAGE_ERRORS, PARENT_NAME_MAX, type ClaimLinkPage, type LinkPageError } from "@/lib/assessment-v2-attempt/claim-link";
import { claimLinkServerDeps } from "@/lib/assessment-v2-attempt/claim-link-server";
import { reportPathOf } from "@/lib/assessment-v2-attempt/test-client";
import { pageMetadata } from "@/lib/metadata";
import { SupportPage } from "@/components/support-page";

export const metadata = pageMetadata({
  path: "/start/save",
  title: "Save the placement report",
  description: "Save your child's math placement report to your account.",
  index: false,
});

/** What a refused click says above the button, when the link still works. */
const OPEN_ERROR: Partial<Record<LinkPageError, string>> = {
  name_required: "Enter your first name. It needs at least 2 letters.",
  busy: "We are busy. Try again in a few minutes.",
  unavailable: "This account is being deleted.",
  too_many_children: `Your account has the most children it can hold (${MAX_CHILDREN}).`,
  email_mismatch: "This link belongs to another email address. Open the newest email we sent.",
  failed: "Something went wrong on our side, and the report is not saved yet. Press the button to try again.",
};

const CLOSED: Record<Exclude<ClaimLinkPage["kind"], "open" | "used">, { title: string; lead: string }> = {
  link_expired: { title: "This link has expired.", lead: "We delete a test that is not saved 7 days after it starts. Your child can take a new test." },
  unknown: { title: "This link does not work.", lead: "Check that you opened the full link from the newest email we sent. A test that is not saved is deleted 7 days after it starts; your child can then take a new test." },
};

// The page the report email's link opens (UNI-345). Opening it changes nothing; the button saves the report to the
// account of the link's email and signs the parent in, so a mail scanner that opens links cannot use the link. Behind
// ASSESSMENT_V2_ENABLED, like the test. /start/* sends no referrer (next.config.ts).
export default async function SaveReportPage({ searchParams }: PageProps<"/start/save">) {
  if (!(await assessmentV2Access()).open) notFound();
  const { t, error } = await searchParams;
  const token = typeof t === "string" ? t : "";
  const shown = LINK_PAGE_ERRORS.find((code) => code === error) ?? null;
  const deps = claimLinkServerDeps();
  const page: ClaimLinkPage = deps ? await claimLinkPage(token, deps) : { kind: "unknown" };

  if (page.kind === "open") {
    const name = page.firstName;
    const problem = shown ? OPEN_ERROR[shown] : undefined;
    return (
      <SupportPage label="Math placement report" title={`Save ${name}'s report`}>
        <p className="lead">This saves {name}&apos;s placement report to your account and signs you in on this device.{page.needsName ? " We make the account with the email address the report went to." : ""}</p>
        {page.otherSignedIn && <p role="status" className="acct-alert">Another account is signed in on this device. This link signs it out.</p>}
        {problem && <p role="alert" className="acct-alert">{problem}</p>}
        <form className="acct-form" method="post" action="/api/assessment-v2/claim-link/use">
          <input type="hidden" name="t" value={token} />
          {page.needsName && (
            <div className={`fld${shown === "name_required" ? " bad" : ""}`}>
              <label htmlFor="save-name">Your first name</label>
              <input id="save-name" name="name" type="text" autoComplete="given-name" required minLength={2} maxLength={PARENT_NAME_MAX} />
            </div>
          )}
          <button className="btn" type="submit">Save the report <span className="arr">→</span></button>
        </form>
      </SupportPage>
    );
  }

  if (page.kind === "used") {
    const report = reportPathOf(page.attemptId);
    const lead = shown === "signin_failed"
      ? "The report is saved to your account. We could not sign you in on this device. Sign in to see it."
      : page.ownerHere ? "This report is saved to your account." : "This report is saved to an account. Sign in to see it.";
    return (
      <SupportPage label="Math placement report" title="Already saved.">
        <p className="lead">{lead}</p>
        {page.ownerHere
          ? <p><Link className="btn" href={report}>Open the report <span className="arr">→</span></Link></p>
          : <p><Link className="btn" href={`/sign-in?next=${encodeURIComponent(report)}`}>Sign in <span className="arr">→</span></Link></p>}
      </SupportPage>
    );
  }

  const text = CLOSED[page.kind];
  return (
    <SupportPage label="Math placement report" title={text.title}>
      <p className="lead">{text.lead}</p>
      <p><Link className="btn" href="/start/test">Start a new test <span className="arr">→</span></Link></p>
    </SupportPage>
  );
}
