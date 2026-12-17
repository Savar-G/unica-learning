import { notFound, redirect } from "next/navigation";
import { ParentProgress } from "@/components/parent-progress";
import { pageMetadata } from "@/lib/metadata";
import { parentDashboard } from "@/lib/parent-dashboard-server";
import { readProgress } from "@/lib/parent-view";
import { signedInParentView } from "@/lib/parent-view-server";

export const metadata = pageMetadata({ path: "/account/progress", title: "Progress", description: "Your child's progress.", index: false });

async function load(childId: string) {
  const reader = await signedInParentView();
  if (!reader) redirect("/sign-in");
  if (!(await parentDashboard())) notFound();
  return (await readProgress(reader, childId, Date.now())) ?? notFound();
}

export default async function Progress({ params }: PageProps<"/account/progress/[child]">) {
  return <ParentProgress {...await load((await params).child)} />;
}
