import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { isPhone } from "@/lib/account-server";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { assessmentStartsPaused } from "@/lib/signup-pause-server";
import { reportAccount, reportChildChoices } from "@/lib/assessment-v2-attempt/server";
import { gradeIsLive, placementLiveLevels } from "@/lib/assessment-v2-attempt/live-levels";
import { isV2Grade } from "@/lib/assessment-v2-attempt/service";
import { pageMetadata } from "@/lib/metadata";
import { SOURCE_KEYS } from "@/lib/visit-source";
import { PlacementTestV2 } from "@/components/placement-v2";
import { StartTestVisit } from "@/components/visit-tags";

export const metadata = pageMetadata({
  path: "/start/test",
  title: "Math placement test",
  description: "A short math placement test.",
  index: false,
});

// The new placement test (Assessment v2, UNI-321): a child starts with a first name and a grade, no account needed.
// Behind ASSESSMENT_V2_ENABLED: a closed switch (test families and admins only unless `on`) shows no page at all.
// During a signup pause, /start keeps the account-first form. Only a page that renders
// counts as /start opening (StartTestVisit): the referral code and the ad test's first step.
export default async function PlacementTestPage({ searchParams }: PageProps<"/start/test">) {
  const query = await searchParams;
  if (assessmentStartsPaused()) {
    const source = new URLSearchParams();
    for (const key of [...SOURCE_KEYS, "referral"]) {
      if (typeof query[key] === "string") source.set(key, query[key]);
    }
    redirect(source.size ? `/start?${source}` : "/start");
  }
  const [access, hdrs, account] = await Promise.all([assessmentV2Access(), headers(), reportAccount()]);
  if (!access.open) notFound();
  const range = placementLiveLevels();
  const value = query["waitlist-grade"];
  const grade = typeof value === "string" && /^\d{1,2}$/.test(value) ? Number(value) : null;
  const waitlistGrade = range && isV2Grade(grade) && !gradeIsLive(grade, range) ? grade : undefined;
  // If the lookup fails, the first-name form still works and the claim can ask which child to save to.
  const childChoices = account && waitlistGrade === undefined
    ? await reportChildChoices(account.parentId).catch(() => undefined)
    : undefined;
  return <>
    <StartTestVisit />
    <PlacementTestV2 mode="new" phone={isPhone(hdrs)} account={account} childChoices={childChoices} liveLevels={range} waitlistGrade={waitlistGrade} />
  </>;
}
