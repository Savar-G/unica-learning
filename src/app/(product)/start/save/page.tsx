import { notFound } from "next/navigation";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { pageMetadata } from "@/lib/metadata";
import { SaveReport } from "@/components/save-report";
import { SupportPage } from "@/components/support-page";

export const metadata = pageMetadata({
  path: "/start/save",
  title: "Save the placement report",
  description: "Save your child's math placement report to your account.",
  index: false,
});

// The page the report email's link opens (UNI-345): /start/save#t=<token>. The token is in the fragment, which the
// browser never sends here, so this server page holds no token and reads nothing; the browser part (SaveReport) reads the
// fragment and posts the token in a body. Opening it changes nothing; the button saves the report to the account of the
// link's email and signs the parent in, so a mail scanner that opens links cannot use the link. Behind
// ASSESSMENT_V2_ENABLED, like the test. Served with Referrer-Policy: same-origin, so the button's post keeps its Origin
// (src/lib/referrer-policy.ts).
export default async function SaveReportPage() {
  if (!(await assessmentV2Access()).open) notFound();
  return (
    <SupportPage label="Math placement report" title="">
      <SaveReport />
    </SupportPage>
  );
}
