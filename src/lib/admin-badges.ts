import "server-only";
import { remainingOpeners } from "@/lib/admin-curriculum";
import { DEFAULT_CURRICULUM_LEVEL, curriculumLevel } from "@/lib/admin-curriculum-levels";
import { supabaseCurriculumStore } from "@/lib/admin-curriculum-store";
import type { AdminBadges } from "@/lib/admin-nav";
import { buildBooks, needsYouCount } from "@/lib/admin-production";
import { readProductionBase, renderAdmin } from "@/lib/admin-store";
import { notIn } from "@/lib/admin-test-families";
import { testIdsFor } from "@/lib/admin-test-families-server";
import { loadProblems } from "@/lib/problems-server";
import { readScanTeamQueue } from "@/lib/scan-team-marks";
import { adminClient } from "@/lib/supabase-auth";

const DAY_MS = 86_400_000;
const NEW_DAYS = 7;

export async function loadAdminBadges(now = Date.now()): Promise<AdminBadges> {
  try {
    const admin = await renderAdmin();
    if (!admin) return {};
    const since = new Date(now - NEW_DAYS * DAY_MS).toISOString();
    const testIds = await testIdsFor(admin);
    const test = new Set(testIds);
    const hidden = notIn(testIds);
    let cardRead = admin.db.rpc("admin_card_setups").select("parent_id").gte("card_saved_at", since);
    if (hidden) cardRead = cardRead.not("parent_id", "in", hidden);
    const [cards, queue, production, curriculum, problems] = await Promise.allSettled([
      cardRead.limit(1000),
      readScanTeamQueue(admin.db, 1, { withTests: false }),
      readProductionBase(admin, testIds),
      curriculumOpeners(),
      loadProblems(admin),
    ]);
    const out: AdminBadges = {};
    if (cards.status === "fulfilled" && !cards.value.error) {
      const fresh = new Set((cards.value.data ?? []).map((c) => c.parent_id)).size;
      if (fresh > 0) out.families = { text: `${fresh} new`, label: `${fresh} new ${fresh === 1 ? "family" : "families"} saved a card this week`, hot: true };
    }
    if (queue.status === "fulfilled") {
      const real = queue.value.realTotal;
      if (real > 0) out.marking = { text: `${real}`, label: `${real} ${real === 1 ? "answer waits" : "answers wait"} for the team`, hot: true };
    }
    if (production.status === "fulfilled") {
      const base = production.value;
      const waiting = needsYouCount(buildBooks({ ...base, runs: base.runs.map((run) => ({ run })), deliveries: [], tests: { show: false, isTest: (p) => test.has(p) } }, new Date(now)));
      const more = base.incomplete ? "+" : "";
      if (waiting > 0) out.production = { text: `${waiting}${more} to do`, label: `${more ? "At least " : ""}${waiting} ${waiting === 1 ? "workbook needs" : "workbooks need"} the team`, hot: true };
    }
    if (curriculum.status === "fulfilled" && curriculum.value > 0) {
      const n = curriculum.value;
      out.curriculum = { text: `${n}`, label: `${n} opening ${n === 1 ? "sheet" : "sheets"} to photograph`, hot: true };
    }
    if (problems.status === "fulfilled") {
      const fresh = problems.value.filter((p) => p.status === "new").length;
      if (fresh > 0) out.health = { text: `${fresh} new`, label: `${fresh} new ${fresh === 1 ? "problem" : "problems"} to fix`, hot: true };
    }
    return out;
  } catch (e) {
    console.error("[admin] sidebar badges failed", e instanceof Error ? e.message : e);
    return {};
  }
}

const CURRICULUM_BADGE_MS = 2500;

async function curriculumOpeners(): Promise<number> {
  const level = curriculumLevel(DEFAULT_CURRICULUM_LEVEL);
  const signal = AbortSignal.timeout(CURRICULUM_BADGE_MS);
  const db = adminClient(signal, { retry: false });
  if (!level || !db) throw new Error("curriculum badge unavailable");
  const codes = level.openers.map((o) => o.sheet);
  return remainingOpeners(level, await supabaseCurriculumStore(db).openerSheets(level.level, codes, signal));
}
