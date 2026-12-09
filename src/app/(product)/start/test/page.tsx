import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { isPhone } from "@/lib/account-server";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { pausedV2Redirect } from "@/lib/assessment-v2-attempt/cutover";
import { reportAccount } from "@/lib/assessment-v2-attempt/server";
import { gradeIsLive, placementLiveLevels } from "@/lib/assessment-v2-attempt/live-levels";
import { isV2Grade } from "@/lib/assessment-v2-attempt/service";
import { pageMetadata } from "@/lib/metadata";
import { PlacementTestV2 } from "@/components/placement-v2";
import { StartTestVisit } from "@/components/visit-tags";

export const metadata = pageMetadata({
  path: "/start/test",
  title: "Math placement test",
  description: "A short math placement test.",
  index: false,
});

// The new placement test (Assessment v2, UNI-321): a child starts with a first name and a grade, no account needed.
// Behind ASSESSMENT_V2_ENABLED: a closed switch (test families and admins only unless `on`) shows no page at all. With
// `on`, a visitor a signup pause closes it to goes to /start, which shows the pause (UNI-333). Only a page that renders
// counts as /start opening (StartTestVisit): the referral code and the ad test's first step.
export default async function PlacementTestPage({ searchParams }: PageProps<"/start/test">) {
  const [access, hdrs, account, query] = await Promise.all([assessmentV2Access(), headers(), reportAccount(), searchParams]);
  if (!access.open) {
    const paused = pausedV2Redirect(process.env, access);
    if (paused) redirect(paused);
    notFound();
  }
  const range = placementLiveLevels();
  const value = query["waitlist-grade"];
  const grade = typeof value === "string" && /^\d{1,2}$/.test(value) ? Number(value) : null;
  const waitlistGrade = range && isV2Grade(grade) && !gradeIsLive(grade, range) ? grade : undefined;
  return <>
    <StartTestVisit />
    <PlacementTestV2 mode="new" phone={isPhone(hdrs)} account={account} liveLevels={range} waitlistGrade={waitlistGrade} />
  </>;
}
