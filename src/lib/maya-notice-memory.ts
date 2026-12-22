import type { NoticeAcceptance, NoticeStore } from "@/lib/maya-notice";

export function memoryNoticeStore(clock: () => number = Date.now): NoticeStore & { rows(): NoticeAcceptance[]; fail(on: boolean): void; carryOver(parentId: string, version: string): void; withdraw(parentId: string, askedAt?: Date): void } {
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
    async save({ parentId, version, acceptedBy, acceptedAt }) {
      check();
      const pressed = Math.min(+acceptedAt, clock());
      if ((withdrawn.get(parentId) ?? -Infinity) >= pressed) return "withdrawn";
      const at = rows.findIndex((r) => r.parentId === parentId && r.version === version);
      if (at >= 0 && rows[at].basis !== "carried_over" && Date.parse(rows[at].acceptedAt) >= pressed) return "saved";
      if (at >= 0) rows.splice(at, 1);
      rows.push({ parentId, version, acceptedBy, acceptedAt: new Date(pressed).toISOString(), basis: "agreed" });
      return "saved";
    },
    carryOver(parentId, version) {
      if (withdrawn.has(parentId) || rows.some((r) => r.parentId === parentId && r.version === version)) return;
      rows.push({ parentId, version, acceptedBy: null, acceptedAt: new Date(clock()).toISOString(), basis: "carried_over" });
    },
    withdraw(parentId, askedAt = new Date(clock())) {
      const asked = Math.max(+askedAt, withdrawn.get(parentId) ?? -Infinity);
      withdrawn.set(parentId, asked);
      const own = rows.some((r) => r.parentId === parentId && r.basis !== "carried_over" && Date.parse(r.acceptedAt) > asked);
      rows.splice(0, rows.length, ...rows.filter((r) => r.parentId !== parentId || (own && (r.basis === "carried_over" || Date.parse(r.acceptedAt) > asked))));
    },
    rows: () => rows.map((r) => ({ ...r })),
    fail: (on) => { failing = on; },
  };
}
