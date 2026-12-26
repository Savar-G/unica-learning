import { workbookWaitlist } from "@/lib/assessment-start-copy";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { pageMetadata } from "@/lib/metadata";
import { parentId, sessionClient } from "@/lib/supabase-auth";
import { isPhone } from "@/lib/account-server";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { publicStartTarget } from "@/lib/assessment-v2-attempt/public-start";
import { SAMPLE_CHILDREN, sampleReportView } from "@/lib/sample-children";
import { AccountSignup } from "@/components/account-signup";
import { ReportLevelPreview } from "@/components/report";
import { SupportPage } from "@/components/support-page";
import { REFERRAL_PATH, referralCode } from "@/lib/referral-contract";

export const metadata = pageMetadata({
  path: "/start",
  title: "Start the free assessment",
  description: "Start the free online math assessment for families in Canada and the United States.",
  index: false,
});

let sample: ReturnType<typeof sampleReportView> | undefined;

function samplePreview() {
  sample ??= sampleReportView();
  return structuredClone(sample);
}

export default async function Start({ searchParams }: PageProps<"/start">) {
  const query = await searchParams;
  if (await parentId(await sessionClient())) {
    const code = referralCode(query.referral);
    redirect(code ? `${REFERRAL_PATH}?referral=${encodeURIComponent(code)}` : "/account");
  }
  const v2 = await publicStartTarget(process.env, query, () => assessmentV2Access(process.env, { signedIn: async () => null }));
  if (v2) redirect(v2);
  const phone = isPhone(await headers());
  const steps = [
    {
      title: "Create your account",
      text: phone ? "Here, on your phone. We email you a code to confirm your email." : "Here. We email you a code to confirm your email.",
    },
    {
      title: "Your child takes the test",
      text: phone ? "Later, on a laptop or tablet. We email you the link to open there." : "On this laptop or tablet, alone, in one sitting.",
    },
    { title: "You get the report", text: "We email a summary. Sign in to see your child's math level and the gaps to work on." },
  ];
  return (
    <SupportPage label="Free math assessment" title="Start the free assessment." wide>
      <p className="lead">The free math assessment is open to families across Canada and the United States. After the report, BC-curriculum families can choose a plan. {workbookWaitlist}</p>
      <ol className="start-steps" aria-label="How it works">
        {steps.map((s, i) => (
          <li key={s.title}>
            <span className="start-n" aria-hidden="true">{i + 1}</span>
            <span><b>{s.title}</b> {s.text}</span>
          </li>
        ))}
      </ol>
      <div className="start-layout">
        <AccountSignup phone={phone} />
        <aside className="start-sample" aria-label="What the report looks like">
          <ReportLevelPreview view={samplePreview()} />
          <p className="small">{SAMPLE_CHILDREN.a.name} is a sample child in Grade 3. Your report uses your own child&apos;s answers.</p>
          <p className="small"><Link href="/sample-report">See the full sample report <span aria-hidden="true">→</span></Link></p>
        </aside>
      </div>
    </SupportPage>
  );
}
