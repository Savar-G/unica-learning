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
import { ParentPage } from "@/components/parent-ui";

export const metadata = pageMetadata({
  path: "/account/learning",
  title: "How your child learns",
  description: "Tell us how your child likes to learn, for their next book.",
  index: false,
});

export default async function LearningPage({ params, searchParams }: PageProps<"/account/learning/[child]">) {
  const { child: id } = await params;
  if (!isUuid(id)) notFound();
  const db = await sessionClient();
  if (!(await parentId(db))) redirect(`/sign-in?next=${encodeURIComponent(learningPath(id))}`);
  const { data: child } = await db.from("children").select(`id, first_name, ${LEARNING_COLUMNS}`).eq("id", id).maybeSingle();
  if (!child) notFound();
  const step = <LearningStep childId={child.id} name={child.first_name} start={fromRow(child)} place="account" editInterests={(await searchParams)?.interests === "1"} />;
  if (await parentDashboard()) {
    return (
      <ParentPage title={`How ${child.first_name} learns`} parent={{ label: "Settings", href: ACCOUNT_PATH }}>
        <div className="pd-legacy support-page">{step}</div>
      </ParentPage>
    );
  }
  return (
    <SupportPage label="Your account" title={`How ${child.first_name} learns.`}>
      <p className="small rpt-back"><Link href="/account">← Your account</Link></p>
      {step}
    </SupportPage>
  );
}
