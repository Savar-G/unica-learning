import type { MemoryNextBookState } from "./next-book-snapshot-memory";
import { dueOrder, holdId, type NextBookDueCursor, type NextBookDueItem, type NextBookDuePage, type NextBookDueReader } from "./next-book-step";

export function memoryNextBookDue(state: MemoryNextBookState): NextBookDueReader & { failNext: boolean; failAfter: number | null; reads: number; returned: string[] } {
  const reader = {
    failNext: false,
    failAfter: null as number | null,
    reads: 0,
    returned: [] as string[],
    async page({ size, after, parents }: { size: number; after: NextBookDueCursor | null; parents: readonly string[] | null }): Promise<NextBookDuePage> {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      reader.reads++;
      if (reader.failNext) { reader.failNext = false; throw new Error("next_book_due_read"); }
      if (reader.failAfter !== null && reader.reads > reader.failAfter) throw new Error("next_book_due_read");
      const wanted = (parentId: string) => !parents || parents.includes(parentId);
      const liveChain = (workbookId: string) => state.snapshots.some(s => s.workbookId === workbookId && s.revision === 1 && !s.held);
      const items: NextBookDueItem[] = [];
      for (const s of state.snapshots) {
        if (s.revision !== 1 || s.held || s.runId || !wanted(s.parentId)) continue;
        items.push({ kind: "chain", anchorUs: s.prepareFrom * 1000, id: s.id, workbookId: s.workbookId, parentId: s.parentId, childId: s.childId,
          trigger: { kind: "snapshot", snapshotId: s.id } });
      }
      for (const c of state.claims) {
        if (c.number !== 1 || !wanted(c.parentId) || liveChain(c.workbookId) || state.snapshots.some(s => s.triggerId === c.id)) continue;
        items.push({ kind: "claim", anchorUs: c.claimedAt * 1000, id: c.id, workbookId: c.workbookId, parentId: c.parentId, childId: c.childId,
          trigger: { kind: "claim", triggerId: c.id } });
      }
      for (const h of state.holds) {
        const book = state.books.find(b => b.id === h.workbookId);
        if (!book || book.number !== 1 || !wanted(book.parentId) || liveChain(h.workbookId)
          || state.claims.some(c => c.workbookId === h.workbookId)
          || state.snapshots.some(s => s.workbookId === h.workbookId && s.held && s.deliveryAuditId === h.deliveryAuditId)) continue;
        items.push({ kind: "hold", anchorUs: h.heldAt * 1000, id: holdId(h.workbookId, h.deliveryAuditId), workbookId: h.workbookId, parentId: book.parentId,
          childId: book.childId, trigger: { kind: "backstop-hold", workbookId: h.workbookId, deliveryAuditId: h.deliveryAuditId } });
      }
      const rest = items.filter(i => after === null || dueOrder(i, after) > 0).sort(dueOrder);
      const page = rest.slice(0, size);
      reader.returned.push(...page.map(i => i.id));
      const last = page.at(-1);
      return { items: page, next: rest.length > size && last ? { anchorUs: last.anchorUs, kind: last.kind, id: last.id } : null };
    },
  };
  return reader;
}
