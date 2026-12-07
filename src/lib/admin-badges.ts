import "server-only";
import { remainingOpeners } from "@/lib/admin-curriculum";
import { DEFAULT_CURRICULUM_LEVEL, curriculumLevel } from "@/lib/admin-curriculum-levels";
import { supabaseCurriculumStore } from "@/lib/admin-curriculum-store";
import type { AdminBadges } from "@/lib/admin-nav";
import { buildBooks, needsYouCount } from "@/lib/admin-production";
import { readProductionBase, renderAdmin } from "@/lib/admin-store";
import { notIn } from "@/lib/admin-test-families";
import { testIdsFor } from "@/lib/admin-test-families-server";
import { readScanTeamQueue } from "@/lib/scan-team-marks";
import { adminClient } from "@/lib/supabase-auth";

// The sidebar's counts (D-315): a badge shows only when something waits. They stream in after the page (the frame
// passes this promise to the sidebar inside a Suspense boundary), so they never hold the page back. The test family ids
// (shared with the page), then two cheap reads at once; a failed read shows no badge, and test families never count:
// both reads leave them out in the database, before any limit.
//
// Families: families whose card was saved in the last 7 days (the site's own record of the save). Marking: answers
// waiting for the team to mark. Production: the books that need the team (no workbook yet, or a draft ready to
// review), by the Production page's own stage rules (admin-production.ts) on the same light reads the page starts
// from (readProductionBase: complete per child, no run details), with test families left out. Plans and delivery has
// no badge yet: no existing reader defines "plan start waiting" cheaply. Curriculum: the opening sheets of Level 3 still
// to photograph (UNI-284), from the service-role table after the admin check; a failed read shows no badge.

const DAY_MS = 86_400_000;
const NEW_DAYS = 7;

export async function loadAdminBadges(now = Date.now()): Promise<AdminBadges> {
  try {
    const admin = await renderAdmin();
    if (!admin) return {};
    const since = new Date(now - NEW_DAYS * DAY_MS).toISOString();
    // Without the test family ids no count can leave them out, so no badge shows (the catch below).
    const testIds = await testIdsFor(admin);
    const test = new Set(testIds);
    const hidden = notIn(testIds);
    let cardRead = admin.db.rpc("admin_card_setups").select("parent_id").gte("card_saved_at", since);
    if (hidden) cardRead = cardRead.not("parent_id", "in", hidden);
    const [cards, queue, production, curriculum] = await Promise.allSettled([
      cardRead.limit(1000),
      // The switch off: the database leaves test and team families out before its limit, and counts the rest.
      readScanTeamQueue(admin.db, 1, { withTests: false }),
      // The real families only: the same read as the page's real families, without the page's run details.
      readProductionBase(admin, testIds),
      curriculumOpeners(),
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
      // Exact: "Needs you" (no workbook yet, or a draft to review) needs no delivery time and no run details.
      const waiting = needsYouCount(buildBooks({ ...base, runs: base.runs.map((run) => ({ run })), deliveries: [], tests: { show: false, isTest: (p) => test.has(p) } }, new Date(now)));
      // A cut read (far more rows than today) counts only the children it read whole: "at least".
      const more = base.incomplete ? "+" : "";
      if (waiting > 0) out.production = { text: `${waiting}${more} to do`, label: `${more ? "At least " : ""}${waiting} ${waiting === 1 ? "workbook needs" : "workbooks need"} the team`, hot: true };
    }
    if (curriculum.status === "fulfilled" && curriculum.value > 0) {
      const n = curriculum.value;
      out.curriculum = { text: `${n}`, label: `${n} opening ${n === 1 ? "sheet" : "sheets"} to photograph`, hot: true };
    }
    return out;
  } catch (e) {
    console.error("[admin] sidebar badges failed", e instanceof Error ? e.message : e);
    return {};
  }
}

/** How long the curriculum count may take before the sidebar shows no curriculum badge. */
const CURRICULUM_BADGE_MS = 2500;

/**
 * The opening sheets of the default level still to photograph: one read of only those sheets' status, cut off after
 * CURRICULUM_BADGE_MS so a slow read never holds the other badges. Throws when the service key or the read fails.
 */
async function curriculumOpeners(): Promise<number> {
  const level = curriculumLevel(DEFAULT_CURRICULUM_LEVEL);
  const signal = AbortSignal.timeout(CURRICULUM_BADGE_MS);
  // No retries: the deadline is the whole read.
  const db = adminClient(signal, { retry: false });
  if (!level || !db) throw new Error("curriculum badge unavailable");
  const codes = level.openers.map((o) => o.sheet);
  return remainingOpeners(level, await supabaseCurriculumStore(db).openerSheets(level.level, codes, signal));
}
