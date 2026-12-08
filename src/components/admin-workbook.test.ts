import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { WorkbookDetail } from "@/lib/admin-store";
import type { Workbook, WorkbookStatus } from "@/lib/workbook-content";
import { V2Tag } from "@/components/admin";
import { PrintAndShip } from "@/components/admin-workbook";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));

// UNI-408: the workbook page's print and ship steps for a v2 book. A v2 book's draft has no run, so step 1 approves it
// here ("Approve for print"); a v1 draft still leads to its run page; after approval both print and ship the same way.
const PARENT = "11111111-1111-4111-8111-111111111111";
const BOOK = "55555555-5555-4555-8555-555555555555";
const RUN = "77777777-7777-4777-8777-777777777777";

function detail(o: { status?: WorkbookStatus; runId?: string | null; pdf?: boolean } = {}): WorkbookDetail {
  const status = o.status ?? "draft";
  const workbook: Workbook = {
    id: BOOK, parentId: PARENT, childId: "22222222-2222-4222-8222-222222222222", number: 2, levels: [4], status,
    pdfPath: o.pdf === false ? null : `${PARENT}/${BOOK}/workbook.pdf`, profileBuild: null, createdAt: "2026-12-08T10:00:00.000Z",
    approvedAt: status === "draft" ? null : "2026-12-08T11:00:00.000Z", printedAt: null, shippedAt: null,
    pages: [], pdfSha256: null, printManifest: null, printedRevision: null,
  };
  return { workbook, delivery: null, deliveryZone: "America/Toronto", child: null, images: {}, audit: [], runId: o.runId ?? null, firstShipped: false } as unknown as WorkbookDetail;
}
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const render = (d: WorkbookDetail, generator: "v1" | "v2") => renderToStaticMarkup(createElement(PrintAndShip, { detail: d, generator, child: "Vera" }));

describe("print and ship for a v2 book", () => {
  it("approves a v2 draft on this page, after its PDF is checked", () => {
    const t = text(render(detail(), "v2"));
    expect(t).toContain("This v2 book is a draft. Open the PDF and check it, then approve it for print.");
    expect(t).toContain("Approve for print");
    expect(t).not.toContain("Open the draft");
  });

  it("offers no approval for a v2 draft without its PDF, nor for a v1 draft, which leads to its run", () => {
    expect(text(render(detail({ pdf: false }), "v2"))).not.toContain("Approve for print");
    const v1 = render(detail({ runId: RUN }), "v1");
    expect(text(v1)).not.toContain("Approve for print");
    expect(v1).toContain(`href="/admin/workbooks/runs/${RUN}"`);
  });

  it("prints an approved v2 book like any workbook: the PDF download and Mark printed", () => {
    const h = render(detail({ status: "approved" }), "v2");
    expect(text(h)).toContain("Mark printed");
    expect(h).toContain(`/admin/workbooks/${BOOK}/pdf?download=1`);
    expect(text(h)).not.toContain("Approve for print");
  });

  it("tags a family that gets v2 workbooks, and no other", () => {
    expect(text(renderToStaticMarkup(createElement(V2Tag, { v2: true })))).toContain("v2");
    expect(renderToStaticMarkup(createElement(V2Tag, { v2: false }))).toBe("");
  });
});
