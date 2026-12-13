import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isPhone } from "@/lib/account-server";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { queryReader, resumePageState } from "@/lib/assessment-v2-attempt/routes";
import { assessmentV2ServerDeps, ownedAttemptChildName, reportAccount } from "@/lib/assessment-v2-attempt/server";
import { pageMetadata } from "@/lib/metadata";
import { PlacementTestV2 } from "@/components/placement-v2";
import { NoticeScreen, PlacementFrame } from "@/components/placement-v2-desk";

export const metadata = pageMetadata({
  path: "/start/resume",
  title: "Finish the math test",
  description: "Pick up the math placement test at the next question.",
  index: false,
});

// A resume link ("email me a link to finish later", UNI-317), a reload of the test, or a signed-in parent's own attempt
// (UNI-321) opens the attempt here, read on the server. A token in the address must match, also for the owner; a notice
// gets no attempt field (S3). The engine switch applies here; a pause of new starts leaves existing attempts usable.
// /start/* sends no referrer (next.config.ts).
export default async function ResumeTestPage({ searchParams }: PageProps<"/start/resume">) {
  const query = await searchParams;
  const [page, hdrs, account] = await Promise.all([
    resumePageState(queryReader(query), assessmentV2Access, assessmentV2ServerDeps, (parentId, attemptId) => ownedAttemptChildName(parentId, attemptId)),
    headers(),
    reportAccount(),
  ]);
  if (!page) notFound();
  if (page.kind === "missing" || page.kind === "expired") {
    return (
      <PlacementFrame>
        <NoticeScreen kind={page.kind} />
      </PlacementFrame>
    );
  }
  return <PlacementTestV2 mode="resume" phone={isPhone(hdrs)} opening={page} account={account} />;
}
