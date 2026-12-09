import { redirect } from "next/navigation";
import { goalsNext, goalsPath } from "@/lib/child-goals";
import { childrenNeedingGoals } from "@/lib/child-goals-server";
import { pageMetadata } from "@/lib/metadata";
import { parentId, sessionClient } from "@/lib/supabase-auth";
import { ChildGoalsForm } from "@/components/child-goals-form";
import { SupportPage } from "@/components/support-page";

export const metadata = pageMetadata({
  path: "/account/goals",
  title: "Your main math goal for your child",
  description: "Choose your main goal before the free math assessment.",
  index: false,
});

// `child` chooses the child named by the start screen or test page. With no child picked, ask for the oldest child's
// missing goal first. When none is needed, continue to the local `next` path (or the parent home).
export default async function GoalsPage({ searchParams }: PageProps<"/account/goals">) {
  const { child, next: rawNext } = await searchParams;
  const next = goalsNext(rawNext);
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) redirect(`/sign-in?next=${encodeURIComponent(goalsPath(next, typeof child === "string" ? child : undefined))}`);

  const waiting = await childrenNeedingGoals(db, parent, typeof child === "string" ? child : undefined);
  const kid = waiting[0];
  if (!kid) redirect(next);
  // After this child: the next child still to answer (several children at once), else `next`.
  const after = typeof child === "string" || waiting.length < 2 ? next : goalsPath(next);

  return (
    <SupportPage label="Free math assessment" title={`Your math goal for ${kid.firstName}.`}>
      <ChildGoalsForm key={kid.id} childId={kid.id} name={kid.firstName} next={after} />
    </SupportPage>
  );
}
