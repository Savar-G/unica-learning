import { requireAdmin } from "@/lib/admin-store";
import { boardView, buildCurriculumView, founderFromAdminName, parseCurriculumQuery, type CurriculumView } from "@/lib/admin-curriculum";
import { curriculumTopicNav } from "@/lib/admin-curriculum-navigation";
import { CURRICULUM_LEVELS, DEFAULT_CURRICULUM_LEVEL, curriculumLevel } from "@/lib/admin-curriculum-levels";
import { supabaseCurriculumStore } from "@/lib/admin-curriculum-store";
import { pageMetadata } from "@/lib/metadata";
import { adminClient } from "@/lib/supabase-auth";
import { AdminFrame } from "@/components/admin-frame";
import { CurriculumBoard } from "@/components/admin-curriculum";
import { TopicDetail } from "@/components/admin-curriculum-detail";
import { CurriculumHeadActions, CurriculumSaveProvider } from "@/components/admin-curriculum-controls";

export const metadata = pageMetadata({ path: "/admin/curriculum", title: "Admin: curriculum", description: "Admin area.", index: false });

// Workbooks > Curriculum (UNI-284): one reference level's topics, how we teach each one, the opening sheets the binder
// still has to give, and the founders' sign-off. The level's files are bundled (admin-curriculum-levels.ts); the
// approvals, method records and sent sheets are read with the service key after the admin check, since those tables are
// service-role only. Only Savar and Cedric sign, each as themselves (their admin_users name). ?stage= filters the topics
// and ?topic= opens one: the browser gets only the topic cards, and the open topic's detail renders here.
export default async function CurriculumPage({ searchParams }: PageProps<"/admin/curriculum">) {
  const admin = await requireAdmin();
  const data = curriculumLevel(DEFAULT_CURRICULUM_LEVEL)!;
  const { stage, topic } = parseCurriculumQuery(await searchParams, data.topics.map((t) => t.number));
  const lead = `Level ${data.level} (pages ${data.unicaPages[0]} to ${data.unicaPages[1]}): how we teach each topic, what is missing from the binder, and founder sign-off.`;
  const db = adminClient();
  let view: CurriculumView | null = null;
  let name: string | null = null;
  if (db) {
    const store = supabaseCurriculumStore(db);
    try {
      const [rows, adminName] = await Promise.all([store.read({ level: data.level, source: data.source, sourceLevel: data.sourceLevel }), store.adminName(admin.userId)]);
      view = buildCurriculumView(data, rows);
      name = adminName;
    } catch (e) {
      console.error("[curriculum] read failed", e instanceof Error ? e.message : String(e));
    }
  }
  const you = founderFromAdminName(name);
  // One save controller around the frame: the head's "Approve all" and every control below share its lock.
  return <CurriculumSaveProvider>
    <AdminFrame email={admin.email} title="Curriculum" lead={lead}
      actions={view ? <CurriculumHeadActions levels={CURRICULUM_LEVELS} level={data.level} you={you} signedByYou={you ? view.counts[you] : 0}
        topics={view.counts.topics} expectedUpdatedAt={you ? view.topicStamps[you] : null} /> : undefined}>
      {view ? <CurriculumBoard view={boardView(view)} you={you} stage={stage} openTopic={topic}
        detail={topic === null ? null : <TopicDetail key={topic} topic={view.topics.find((t) => t.number === topic)!} level={data.level} you={you}
          navigation={curriculumTopicNav(view.topics, topic, you)} />} />
        : <p className="adm-empty" role="status">The curriculum could not be loaded right now. Reload the page in a minute.</p>}
    </AdminFrame>
  </CurriculumSaveProvider>;
}
