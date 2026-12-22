import type { NoticeAcceptance, NoticeStore } from "@/lib/maya-notice";

export function memoryNoticeStore(clock: () => number = Date.now): NoticeStore & { rows(): NoticeAcceptance[]; fail(on: boolean): void; carryOver(parentId: string, version: string): void; withdraw(parentId: string): void } {
  const rows: NoticeAcceptance[] = [];
  const withdrawn = new Map<string, number>();
  let failing = false;
  const check = () => { if (failing) throw new Error("notice store failed"); };
  return {
    async read(parentId, version) {
      check();
      const row = rows.find((r) => r.parentId === parentId && r.version === version);
      return row ? { ...row } : null;
    },
    async save({ parentId, version, acceptedBy, planStart }) {
      check();
      if (planStart && (withdrawn.get(parentId) ?? -Infinity) >= Date.parse(planStart.shownAt)) return "withdrawn";
      const at = rows.findIndex((r) => r.parentId === parentId && r.version === version);
      if (at >= 0 && rows[at].basis !== "carried_over") return "saved";
      if (at >= 0) rows.splice(at, 1);
      rows.push({ parentId, version, acceptedBy, acceptedAt: planStart?.at ?? new Date(clock()).toISOString(), basis: planStart ? "plan_start" : "agreed" });
      return "saved";
    },
    carryOver(parentId, version) {
      if (withdrawn.has(parentId) || rows.some((r) => r.parentId === parentId && r.version === version)) return;
      rows.push({ parentId, version, acceptedBy: null, acceptedAt: new Date(clock()).toISOString(), basis: "carried_over" });
    },
    withdraw(parentId) {
      withdrawn.set(parentId, clock());
      rows.splice(0, rows.length, ...rows.filter((r) => r.parentId !== parentId));
    },
    rows: () => rows.map((r) => ({ ...r })),
    fail: (on) => { failing = on; },
  };
}
