import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { draftPdfUrl, draftSamplePages } from "@/lib/admin-store";
import type { Database } from "@/lib/database";

vi.mock("server-only", () => ({}));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const child = id(1), assessment = "aaaaaaaa-0000-4000-8000-000000000002";
const sign = "/storage/v1/object/sign/workbook-pages";

function session(rows: Record<string, unknown[]>) {
  const reads: Record<string, Record<string, string>> = {};
  const signatures: { path: string; body: unknown }[] = [];
  const db = createClient<Database>("https://fixture.invalid", "test", { global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.startsWith("/storage/")) {
      const body = JSON.parse(String(init?.body));
      signatures.push({ path: url.pathname, body });
      return Response.json(body.paths?.map((path: string) => ({ path, signedURL: `/signed/${path}` })) ?? { signedURL: "/signed/book.pdf" });
    }
    const table = url.pathname.split("/").at(-1)!;
    reads[table] = Object.fromEntries(url.searchParams);
    return Response.json(rows[table] ?? []);
  } } });
  return { db, userId: id(3), email: "admin@example.invalid", reads, signatures };
}

it("samples the newest matching Book 1 in run order, even when frame rows arrive out of order", async () => {
  const runs = [14, 13, 12, 11].map(n => ({ id: id(n), draft_id: id(n + 10) }));
  const image = (name: string) => ({ path: `${id(4)}/${id(22)}/${name}.png` });
  const pages = [{ image: image("proof"), proof: true }, { image: image("first") }, { image: image("last") }];
  const a = session({
    workbook_runs: runs,
    workbook_run_frames: [
      { run_id: id(11), assessmentId: assessment }, { run_id: id(12), assessmentId: assessment },
      { run_id: id(13), assessmentId: assessment.toUpperCase() }, { run_id: id(14), assessmentId: assessment },
    ],
    workbook_drafts: runs.map(r => ({ id: r.draft_id, number: r.draft_id === id(24) ? 2 : 1 })),
    workbook_draft_revisions: [{ rendering: { pages } }],
  });
  const paths = [image("first").path, image("last").path];
  expect(await draftSamplePages(a, child, assessment)).toEqual({
    draftId: id(22), urls: paths.map(path => `https://fixture.invalid/storage/v1/signed/${path}`),
  });
  expect(a.reads.workbook_runs).toMatchObject({ child_id: `eq.${child}`, number: "eq.1", draft_id: "not.is.null", order: "created_at.desc", limit: "10" });
  expect(a.reads.workbook_run_frames).toEqual({
    select: "run_id,assessmentId:frame->planning->placement->profile->assessment->assessmentId",
    run_id: `in.(${runs.map(r => r.id).join(",")})`,
  });
  expect(a.reads.workbook_draft_revisions).toMatchObject({ draft_id: `eq.${id(22)}`, order: "revision.desc", limit: "1" });
  expect(a.signatures).toEqual([{ path: sign, body: { paths, expiresIn: 600 } }]);
});

it("skips the revision read and signing for missing or non-string assessment IDs", async () => {
  const values = [undefined, null, [assessment], { assessmentId: assessment }, 42, true];
  const a = session({
    workbook_runs: values.map((_, i) => ({ id: id(i), draft_id: id(i + 10) })),
    workbook_drafts: values.map((_, i) => ({ id: id(i + 10), number: 1 })),
    workbook_run_frames: values.map((assessmentId, i) => ({ run_id: id(i), assessmentId })),
  });
  expect(await draftSamplePages(a, child, assessment)).toEqual({ draftId: null, urls: [] });
  expect(a.reads.workbook_draft_revisions).toBeUndefined();
  expect(a.signatures).toEqual([]);
});

it("reads and signs only the PDF path from the requested run's latest revision", async () => {
  const pdfPath = `${id(4)}/${id(21)}/workbook.pdf`;
  const a = session({ workbook_runs: [{ draft_id: id(21) }], workbook_draft_revisions: [{ pdfPath }] });
  expect(await draftPdfUrl(a, id(11))).toBe("https://fixture.invalid/storage/v1/signed/book.pdf");
  expect(a.reads.workbook_runs).toEqual({ select: "draft_id", id: `eq.${id(11)}`, limit: "1" });
  expect(a.reads.workbook_draft_revisions).toEqual({ select: "pdfPath:rendering->pdfPath", draft_id: `eq.${id(21)}`, order: "revision.desc", limit: "1" });
  expect(a.signatures).toEqual([{ path: `${sign}/${pdfPath}`, body: { expiresIn: 600 } }]);
});

it.each([{}, { pdfPath: null }, { pdfPath: "" }, { pdfPath: 0 }, { pdfPath: false }])("does not sign a missing PDF path (%j)", async revision => {
  const a = session({ workbook_runs: [{ draft_id: id(21) }], workbook_draft_revisions: [revision] });
  expect(await draftPdfUrl(a, id(11))).toBeNull();
  expect(a.signatures).toEqual([]);
});

it.each([
  { pdfPath: 42 }, { pdfPath: true }, { pdfPath: ["other.pdf"] }, { pdfPath: { path: "other.pdf" } },
])("rejects a malformed PDF path before signing (%j)", async revision => {
  const a = session({ workbook_runs: [{ draft_id: id(21) }], workbook_draft_revisions: [revision] });
  await expect(draftPdfUrl(a, id(11))).rejects.toThrow(TypeError);
  expect(a.signatures).toEqual([]);
});
