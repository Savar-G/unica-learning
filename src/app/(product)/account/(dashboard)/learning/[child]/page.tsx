import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { isUuid } from "@/lib/assessment-store";
import { fromRow, LEARNING_COLUMNS, learningPath } from "@/lib/learning-style";
import { pageMetadata } from "@/lib/metadata";
import { parentDashboard } from "@/lib/parent-dashboard-server";
import { ACCOUNT_PATH } from "@/lib/parent-shell";
import { parentId, sessionClient } from "@/lib/supabase-auth";
import { LearningStep } from "@/components/learning";
import { SupportPage } from "@/components/support-page";

export const metadata = pageMetadata({
  path: "/account/learning",
  title: "How your child learns",
  description: "Tell us how your child likes to learn, for their next book.",
  index: false,
});

// How a child learns (#126), from the account: the same questions as on the report, to answer later or change.
// Read with the parent's own session: row-level security returns only their children, so another family's id finds
// nothing. The Account tab (#555) links here, so a family with the dashboard goes back to it.
export default async function LearningPage({ params, searchParams }: PageProps<"/account/learning/[child]">) {
  const { child: id } = await params;
  if (!isUuid(id)) notFound();
  const db = await sessionClient();
  if (!(await parentId(db))) redirect(`/sign-in?next=${encodeURIComponent(learningPath(id))}`);
  const { data: child } = await db.from("children").select(`id, first_name, ${LEARNING_COLUMNS}`).eq("id", id).maybeSingle();
  if (!child) notFound();
  const back = (await parentDashboard()) ? ACCOUNT_PATH : "/account";
  return (
    <SupportPage label="Your account" title={`How ${child.first_name} learns.`}>
      <p className="small rpt-back"><Link href={back}>← Your account</Link></p>
      <LearningStep childId={child.id} name={child.first_name} start={fromRow(child)} place="account" editInterests={(await searchParams)?.interests === "1"} />
    </SupportPage>
  );
}
