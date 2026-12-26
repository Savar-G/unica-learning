import "server-only";
import { notFound, redirect } from "next/navigation";
import { parentId, sessionClient } from "@/lib/supabase-auth";
import { familyZone, oldestChildRegion, type FamilyZone } from "@/lib/family-time";
import { parentChatUsage } from "@/lib/maya-chat-server";
import { parentDashboard } from "@/lib/parent-dashboard-server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";

export async function parentNotesFamily(childId: string) {
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) redirect("/sign-in");
  const [{ data: family, error }, { data: children, error: childError }] = await Promise.all([
    db.from("parents").select("postal, time_zone").eq("id", parent).maybeSingle(),
    db.from("children").select("id, first_name, grade, province, country, subdivision, created_at").eq("parent_id", parent).order("created_at").order("id"),
  ]);
  if (error || childError) throw new Error("Parent notes family could not be read");
  if (!family) redirect("/account/finish");
  const child = children?.find((c) => c.id === childId);
  if (!child) notFound();
  const zone = familyZone({ timeZone: family.time_zone, postal: family.postal, ...oldestChildRegion(children ?? []) });
  const dashboard = await parentDashboard();
  const view = dashboard?.children.find((c) => c.id === child.id);
  return { db, parent, child, zone, mayaTab: !!view?.tabs.includes("maya"), shell: dashboard !== null };
}

export async function mayaWeek(db: SupabaseClient<Database>, parent: string, zone: FamilyZone, child: { id: string; grade: number }) {
  const chats = await parentChatUsage(db, parent, [child], zone);
  return { chat: chats.get(child.id) };
}
