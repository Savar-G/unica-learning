import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isPhone } from "@/lib/account-server";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { resumePageState } from "@/lib/assessment-v2-attempt/routes";
import { assessmentV2ServerDeps } from "@/lib/assessment-v2-attempt/server";
import { pageMetadata } from "@/lib/metadata";
import { PlacementTestV2 } from "@/components/placement-v2";
import { NoticeScreen, PlacementFrame } from "@/components/placement-v2-desk";

export const metadata = pageMetadata({
  path: "/start/resume",
  title: "Finish the math test",
  description: "Pick up the math placement test at the next question.",
  index: false,
});

// A resume link ("email me a link to finish later", UNI-317) or a reload of the test (UNI-321) opens the attempt here,
// read on the server by its token. Behind ASSESSMENT_V2_ENABLED, like /start/test.
export default async function ResumeTestPage({ searchParams }: PageProps<"/start/resume">) {
  const query = await searchParams;
  const page = await resumePageState({ get: (key) => (typeof query[key] === "string" ? query[key] : null) }, () => assessmentV2Access(), assessmentV2ServerDeps);
  if (!page) notFound();
  if (page.kind === "missing") {
    return (
      <PlacementFrame>
        <NoticeScreen kind="missing" />
      </PlacementFrame>
    );
  }
  return <PlacementTestV2 mode="resume" phone={isPhone(await headers())} attemptId={page.attemptId} token={page.token} initial={page.view} />;
}
