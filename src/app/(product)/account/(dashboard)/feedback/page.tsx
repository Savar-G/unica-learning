import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { FeedbackForm } from "@/components/feedback-form";
import { FeedbackLayout } from "@/components/feedback-page";
import { FEEDBACK_PATH, FEEDBACK_SIGN_IN, feedbackProduct, feedbackSource } from "@/lib/feedback";
import { DESK_COOKIE, DESK_HOME, deskAccess } from "@/lib/desk";
import { pageMetadata } from "@/lib/metadata";
import { parentId, sessionClient } from "@/lib/supabase-auth";

export const metadata = pageMetadata({ path: FEEDBACK_PATH, title: "Feedback", description: "Send feedback to Unica Learning.", index: false });

export default async function FeedbackPage({ searchParams }: PageProps<"/account/feedback">) {
  const parent = await parentId(await sessionClient());
  if (!parent) redirect(FEEDBACK_SIGN_IN);
  if (deskAccess((await cookies()).get(DESK_COOKIE)?.value, parent).state === "open") redirect(DESK_HOME);
  const query = await searchParams;
  return <FeedbackLayout>
    <FeedbackForm initialProduct={feedbackProduct(query.product) ?? ""} childId={typeof query.child === "string" ? query.child : null} source={feedbackSource(query.from)} />
  </FeedbackLayout>;
}
