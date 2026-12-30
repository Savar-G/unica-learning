import { setProductObserver } from "@/lib/product-monitoring";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const f = vi.hoisted(() => ({ start: "started", identify: "identified" as string | string[], normalize: true, uploads: 0, calls: [] as string[], spread: false, unsplit: false, admit: "reserved" as string | string[], tokens: [] as string[], saved: [] as string[], refuse: "qr", storageFails: 0, recover: "pending", filed: "child" as string | string[], candidateChild: {} as Record<string, string>, closed: [] as string[],
  held: null as null | { id: string; child_id?: string; printed_revision: string; sent_at: string | null }, keep: false, calibration: null as null | { state: string; printed_revision: string }, deleted: [] as string[],
  job: null as null | { state: string; blocked_reason: string | null }, swap: "pending" as string, cleaned: [] as string[] }));
const rejection = vi.hoisted(() => ({
  write: vi.fn<(args: { p_parent: string; p_id: string; p_reason: string }) =>
    { data: string | null; error: { code: string } | null }>(),
  legacy: vi.fn(),
  spreadStart: null as string | null,
  spreadFinish: null as string | null,
  throwOnIdentify: false,
}));
const ai = vi.hoisted(() => vi.fn(() => { throw new Error("S1 must not dispatch AI"); }));
const layoutRow = vi.hoisted(() => ({ value: null as Record<string, unknown> | null, parent: "", result: null as unknown }));
vi.mock("@/lib/ai-client", () => ({ aiClient: ai }));
const later = vi.hoisted(() => ({ tasks: [] as (() => Promise<void>)[], retake: "ready", retakeOriginal: false, checks: true, crops: [] as string[], fail: false, preview: "ready", photoChecks: [] as string[] }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => { later.tasks.push(task); } }));
vi.mock("@/lib/scan-marking-access", () => ({ scanChecksAccess: async () => later.checks }));
vi.mock("@/lib/scan-crops-store", () => ({ scanCropStore: () => ({}) }));
vi.mock("@/lib/scan-photo-check-start", () => ({ startPhotoCheck: async (_a: unknown, _p: string, photo: string) => { later.photoChecks.push(photo); } }));
vi.mock("@/lib/scan-crops", () => ({
  readScanPreview: async () => ({ status: later.preview }),
  runScanCrops: async (store: Partial<import("@/lib/scan-crops").ScanCropStore>, ref: { parent: string; photo: string }, token: string) => {
    if (store.finish && later.retake === "identified") {
      await store.finish({ ...ref, token, state: "ready", result: { review: "retake" }, bytes: 1 });
      return { status: "ready", original: true };
    }
    if (store.finish) return { status: later.retake, reason: "qr-mismatch", original: later.retakeOriginal };
    if (later.fail) throw new Error("storage");
    later.crops.push(ref.photo);
    return { status: "ready" };
  },
}));
vi.mock("@/lib/scan-photo-image", () => ({
  readScanBody: async () => new Uint8Array([1]),
  normalizeScanPhoto: async (_input: Uint8Array, _limits: unknown, contractFor: (token: string) => Promise<unknown>, allowUnreadable = false) => {
    if (!f.normalize && allowUnreadable && f.refuse === "qr") return { bytes: new Uint8Array([1]), width: 10, height: 20, token: "", spread: null };
    if (!f.normalize) throw new Error(f.refuse);
    if (layoutRow.value) {
      layoutRow.result = await contractFor("qrTokenLeft000000000");
      if (layoutRow.result === "unsupported") throw new Error("page");
    }
    const one = (token: string) => ({ token, bytes: new Uint8Array([1]), width: 10, height: 20 });
    return { ...one("qrTokenLeft000000000"), spread: f.spread ? [one("qrTokenLeft000000000"), one("qrTokenRight00000000")] : null,
      alternateToken: f.unsplit ? "qrTokenRight00000000" : undefined };
  },
}));
vi.mock("@/lib/scan-photo-server", () => ({
  scanJson: (data: unknown, status = 200) => Response.json(data, { status }),
  scanPath: () => "family/photo/photo.jpg", SCAN_BUCKET: "scan-photos",
  scanView: async () => ({ id: "photo", child_id: "child", state: "pending" }),
  cleanupScanPhoto: async (_a: unknown, _p: string, photo: string) => { f.cleaned.push(photo); return true; },
  scanSession: async () => ({ parent: "family", photoOpen: async () => true, childOpen: async (child: string) => !f.closed.includes(child), admin: {
    from: (table: string) => ({ select: (columns = "") => {
      let token = "";
      const layout = table === "workbook_pages" && columns.includes("generator");
      const chain = { single: async () => ({ data: { input_bytes: 100, output_bytes: 100, decoded_pixels: 100 } }), eq: (key: string, value: string) => {
        if (key === "qr_token") token = value;
        if (layout && key === "parent_id") layoutRow.parent = value;
        return chain;
      },
        maybeSingle: async () => ({ data: layout ? (token === "qrTokenLeft000000000" ? layoutRow.value : null) : table === "workbook_pages" ? { id: "page", page_number: 24, workbook_id: "book", book: { number: 2 }, workbooks: f.candidateChild[token] ? { child_id: f.candidateChild[token] } : null } : table === "scan_photos" ? columns.includes("sent_at") ? f.held : { child_id: Array.isArray(f.filed) ? f.filed.shift() : f.filed } : table === "scan_calibrations" ? f.calibration : table === "scan_marking_jobs" ? f.job : null, error: null }) };
      return chain;
    } }),
    rpc: async (name: string, args: { p_parent: string; p_token?: string; p_id: string; p_kind?: string; p_old?: string; p_action?: string; p_reason: string }) => {
      f.calls.push(name);
      if (name === "identify_scan_photo") {
        if (rejection.throwOnIdentify && args.p_id !== id) throw new Error("synthetic internal detail");
        f.tokens.push(args.p_token!);
        const answer = Array.isArray(f.identify) ? f.identify.shift() ?? "identified" : f.identify;
        return { data: answer };
      }
      if (name === "reject_scan_photo") return rejection.write({ p_parent: args.p_parent, p_id: args.p_id, p_reason: args.p_reason });
      if (name === "change_scan_photo" && args.p_action === "reject") { rejection.legacy(args); return { data: "rejected" }; }
      if (name === "start_scan_photo" && args.p_id !== id && rejection.spreadStart) return { data: rejection.spreadStart };
      if (name === "finish_scan_photo" && args.p_id !== id && rejection.spreadFinish) return { data: rejection.spreadFinish };
      if (name === "change_scan_photo" && args.p_action === "save") f.saved.push(args.p_id!);
      if (name === "change_scan_photo" && args.p_action === "delete") { f.deleted.push(args.p_id!); return { data: "deleted" }; }
      if (name === "stage_unmatched_scan" || name === "finish_unmatched_scan") return { data: true };
      if (name === "retain_scan_manual_review") return { data: true };
      if (name === "stage_scan_retake") return { data: true };
      if (name === "commit_scan_retake") {
        if (f.keep) return { data: "duplicate" };
        if (f.swap === "pending" && args.p_kind !== "unfinished") f.deleted.push(args.p_old!);
        return { data: f.swap };
      }
      if (name === "admit_scan_photo_v2") return { data: Array.isArray(f.admit) ? f.admit.shift() ?? "reserved" : f.admit };
      if (name === "recover_scan_photo") return { data: f.recover };
      return { data: name === "start_scan_photo" ? f.start : name === "change_scan_photo" ? "saved" : "pending" };
    },
    storage: { from: () => ({ upload: async () => { f.uploads++; return f.uploads > 1 && f.storageFails-- > 0 ? { error: new Error("lost") } : {}; } }) },
  } }),
}));
import { POST, PUT } from "./route";
const id = "00000000-0000-4000-8000-000000000001";
const put = () => PUT(new Request(`https://unicalearning.com/api/account/scans/${id}`, { method: "PUT", headers: { Origin: "https://unicalearning.com" }, body: new Uint8Array([1]) }), { params: Promise.resolve({ id }) });
beforeEach(() => { vi.clearAllMocks(); setProductObserver(null); later.tasks = []; later.checks = true; later.crops = []; later.retake = "ready"; later.retakeOriginal = false; later.fail = false; later.preview = "ready"; later.photoChecks = []; f.start = "started"; f.identify = "identified"; f.normalize = true; f.uploads = 0; f.calls = []; f.spread = false; f.unsplit = false; f.admit = "reserved"; f.tokens = []; f.saved = []; f.refuse = "qr"; f.storageFails = 0; f.recover = "pending"; f.filed = "child"; f.candidateChild = {}; f.closed = []; f.held = null; f.calibration = null; f.deleted = []; f.job = null; f.swap = "pending"; f.cleaned = []; f.keep = false; ai.mockClear(); vi.stubEnv("OPENROUTER_API_KEY", "synthetic-configured-key"); });
beforeEach(() => {
  Object.assign(layoutRow, { value: null, parent: "", result: null });
  rejection.write.mockReset().mockReturnValue({ data: "rejected", error: null });
  rejection.spreadStart = null;
  rejection.spreadFinish = null;
  rejection.throwOnIdentify = false;
});
afterEach(() => { setProductObserver(null); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
it("stores one normalized photo with zero AI dispatches when a key is configured", async () => {
  expect((await put()).status).toBe(200); expect(f.uploads).toBe(1);
  expect(f.calls).toEqual(["start_scan_photo", "identify_scan_photo", "finish_scan_photo"]);
  expect(ai).not.toHaveBeenCalled();
});

it.each(["qr", "page"])("offers a normalized %s refusal without submitting it", async (reason) => {
  vi.stubEnv("SCAN_MANUAL_REVIEW_ENABLED", "on");
  f.normalize = reason !== "qr";
  f.identify = "page";
  expect(await (await put()).json()).toEqual({ error: reason });
  expect(f.calls).toEqual(["start_scan_photo", ...(reason === "qr" ? [] : ["identify_scan_photo"]), "stage_unmatched_scan", "finish_unmatched_scan"]);
  expect(f.uploads).toBe(1);
  expect(f.cleaned).toEqual([]);
  expect(ai).not.toHaveBeenCalled();
});

const printContract = {
  version: 1, workbookId: "book", page: 2,
  coordinates: { units: "image-px", origin: "top-left", x: "right", y: "down", orientation: "portrait",
    image: { width: 1275, height: 1650 }, scale: { x: 150 / 72, y: 150 / 72 } },
  marks: { anchor: "outer-corner", order: ["tl", "tr", "br", "bl"], points: {
    tl: { x: 75, y: 75 }, tr: { x: 1087.5, y: 75 }, br: { x: 1087.5, y: 1575 }, bl: { x: 75, y: 1575 },
  } },
  fingerprints: { content: "invented", image: "f".repeat(64) },
};

it("passes parent-scoped v2 layout metadata to normalization and refuses unsupported metadata before identifying", async () => {
  layoutRow.value = { workbook_id: "book", page_number: 2, workbooks: { generator: "v2" }, image_width: 1275, image_height: 1650, print_contract: printContract };
  expect((await put()).status).toBe(200);
  expect(layoutRow.parent).toBe("family");
  expect(layoutRow.result).toMatchObject({ layout: { version: 2, side: "back" } });
  layoutRow.value.print_contract = { ...printContract, layout: { version: 99, side: "back" } };
  f.calls = [];
  const refused = await put();
  expect(refused.status).toBe(422);
  expect(await refused.json()).toEqual({ error: "page" });
  expect(f.calls).toEqual(["start_scan_photo", "reject_scan_photo"]);
  expect(f.uploads).toBe(1);
});
it.each([null, printContract])("identifies a legacy v1 page with absent or valid scan metadata", async (contract) => {
  layoutRow.value = { workbook_id: "book", page_number: 2, workbooks: { generator: "v1" }, image_width: 1275, image_height: 1650, print_contract: contract };
  expect((await put()).status).toBe(200);
  expect(layoutRow.result).toEqual(contract);
  expect(f.calls).toEqual(["start_scan_photo", "identify_scan_photo", "finish_scan_photo"]);
  expect(f.uploads).toBe(1);
});

it.each([
  ["v1", { ...printContract, workbookId: "another-book" }],
  ["v1", { ...printContract, page: 9 }],
  ["v1", { ...printContract, version: 99 }],
  ["v2", null],
] as const)("refuses an inconsistent %s print contract before identification or upload", async (generator, contract) => {
  layoutRow.value = { workbook_id: "book", page_number: 2, workbooks: { generator }, image_width: 1275, image_height: 1650, print_contract: contract };
  const refused = await put();
  expect(refused.status).toBe(422);
  expect(await refused.json()).toEqual({ error: "page" });
  expect(f.calls).toEqual(["start_scan_photo", "reject_scan_photo"]);
  expect(f.uploads).toBe(0);
});

it("does not create an object for a refused family admission, unreadable QR or wrong page", async () => {
  f.start = "busy"; expect((await put()).status).toBe(409); expect(f.uploads).toBe(0);
  expect(rejection.write).not.toHaveBeenCalled();
  f.start = "started"; f.normalize = false; expect((await put()).status).toBe(422); expect(f.uploads).toBe(0);
  f.normalize = true; f.identify = "page"; expect((await put()).status).toBe(422); expect(f.uploads).toBe(0);
  expect(ai).not.toHaveBeenCalled();
});
it("returns the original pending photo on a repeated PUT without another object", async () => {
  f.start = "pending"; expect((await put()).status).toBe(200); expect(f.uploads).toBe(0);
  expect(f.calls).toEqual(["start_scan_photo"]);
});
it("starts the page check right after the photo is stored, only for a family that gets checks (#915)", async () => {
  expect((await put()).status).toBe(200);
  expect(later.tasks).toHaveLength(1);
  await later.tasks[0](); expect(later.crops).toEqual([id]);
  later.tasks = []; later.crops = []; later.checks = false;
  expect((await put()).status).toBe(200); await later.tasks[0](); expect(later.crops).toEqual([]);
  later.tasks = []; later.checks = true; later.fail = true;
  expect((await put()).status).toBe(200); await expect(later.tasks[0]()).resolves.toBeUndefined();
  later.tasks = []; f.identify = "page"; expect((await put()).status).toBe(422); expect(later.tasks).toHaveLength(0);
  expect(ai).not.toHaveBeenCalled();
});
it("starts the photo check when a photo is saved after its page check already finished (#915 review)", async () => {
  const save = () => POST(new Request(`https://unicalearning.com/api/account/scans/${id}`, { method: "POST", headers: { Origin: "https://unicalearning.com" } }), { params: Promise.resolve({ id }) });
  expect((await save()).status).toBe(200);
  expect(later.tasks).toHaveLength(1); await later.tasks[0](); expect(later.photoChecks).toEqual([id]);
  later.tasks = []; later.photoChecks = []; later.preview = "busy";
  expect((await save()).status).toBe(200); await later.tasks[0](); expect(later.photoChecks).toEqual([]);
  later.tasks = []; later.preview = "ready"; later.checks = false;
  expect((await save()).status).toBe(200); await later.tasks[0](); expect(later.photoChecks).toEqual([]);
});
it("stores the two pages of an open book as two photos, each bound by its own code (#915)", async () => {
  f.spread = true;
  const answer = await (await put()).json();
  expect(f.tokens).toEqual(["qrTokenLeft000000000", "qrTokenRight00000000"]);
  expect(f.uploads).toBe(2);
  expect(f.calls.filter((c) => c === "admit_scan_photo_v2")).toHaveLength(1);
  expect(answer.spread).toMatchObject({ state: "saved" });
  expect(f.saved).toEqual([answer.spread.id]);
  expect(answer.spread.id).not.toBe(id);
});
it.each([false, true])("stores one unsplit photo with an alternate code when the first is a duplicate (%s)", async (duplicate) => {
  f.unsplit = true;
  if (duplicate) f.identify = ["duplicate", "identified"];
  const response = await put();
  expect(response.status).toBe(200);
  expect(f.tokens).toEqual(duplicate ? ["qrTokenLeft000000000", "qrTokenRight00000000"] : ["qrTokenLeft000000000"]);
  expect(f.uploads).toBe(1);
  expect((await response.json()).spread).toBeUndefined();
});
it.each([false, true])("tries the other QR when the first child's scanning is closed (preflight: %s)", async (preflight) => {
  f.unsplit = true;
  f.closed = ["sibling"];
  if (preflight) f.candidateChild["qrTokenLeft000000000"] = "sibling";
  else f.filed = ["sibling", "child"];
  const response = await put();
  expect(response.status).toBe(200);
  expect(f.tokens).toEqual(preflight ? ["qrTokenRight00000000"] : ["qrTokenLeft000000000", "qrTokenRight00000000"]);
  expect(f.uploads).toBe(1);
  expect((await response.json()).spread).toBeUndefined();
});

it("returns the page refusal when both identified children are closed", async () => {
  f.unsplit = true;
  f.filed = ["sibling", "another-sibling"];
  f.closed = ["sibling", "another-sibling"];
  const response = await put();
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: "page" });
  expect(f.uploads).toBe(0);
});

it("keeps the left page when the right page cannot be admitted, and answers why (#915)", async () => {
  f.spread = true; f.admit = "frequency";
  const answer = await (await put()).json();
  expect(f.uploads).toBe(1);
  expect(answer.photo).toMatchObject({ id: "photo" });
  expect(answer.spread).toMatchObject({ state: "frequency", page: 24 });
});
const skipBusyWait = () => {
  const real = globalThis.setTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number) => real(run, ms === 1000 ? 0 : ms)) as typeof setTimeout);
};

it("asks again for a slot when the phone's own uploads fill them, instead of dropping the right page (#965 review)", async () => {
  skipBusyWait();
  f.spread = true; f.admit = ["busy", "busy", "reserved"];
  const answer = await (await put()).json();
  expect(f.calls.filter((c) => c === "admit_scan_photo_v2")).toHaveLength(3);
  expect(answer.spread).toMatchObject({ state: "saved" });
  expect(answer.spread.page).toBeUndefined();
});
it("names a right page that stays busy, so the parent can photograph it alone (#965 review)", async () => {
  skipBusyWait();
  f.spread = true; f.admit = ["busy", "busy", "busy", "busy", "busy"];
  const answer = await (await put()).json();
  expect(f.calls.filter((c) => c === "admit_scan_photo_v2")).toHaveLength(4);
  expect(answer.spread).toMatchObject({ state: "busy", page: 24 });
});
it("reconciles a lost Storage answer for the right page: stored after all, it is saved; not stored, it is left to expire (#965 review)", async () => {
  f.spread = true; f.storageFails = 1; f.recover = "pending";
  let answer = await (await put()).json();
  expect(f.calls).toContain("recover_scan_photo");
  expect(answer.spread).toMatchObject({ state: "saved" });
  f.calls = []; f.saved = []; f.uploads = 0; f.storageFails = 1; f.recover = "waiting";
  answer = await (await put()).json();
  expect(answer.spread).toMatchObject({ state: "uncertain", page: 24 });
  expect(f.saved).toEqual([]);
});
it("answers a spread with pages that are not flat with its own reason (#965 review)", async () => {
  f.normalize = false; f.refuse = "flat";
  const response = await put();
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: "flat" });
});
it("lets the right page take this photo when the left page already has one, and adds no other photo (#915)", async () => {
  f.spread = true; f.identify = ["duplicate", "identified"];
  const answer = await (await put()).json();
  expect(f.tokens).toEqual(["qrTokenLeft000000000", "qrTokenRight00000000"]);
  expect(f.uploads).toBe(1);
  expect(f.calls).not.toContain("admit_scan_photo_v2");
  expect(answer.spread).toBeUndefined();
});
it("refuses a spread whose pages both refuse, with the first page's reason (#915)", async () => {
  f.spread = true; f.identify = ["duplicate", "duplicate"];
  expect((await put()).status).toBe(422); expect(f.uploads).toBe(0);
});

it("files a sibling's page with that child only when the sibling's plan opens scanning (#915)", async () => {
  f.filed = "sibling"; expect((await put()).status).toBe(200); expect(f.uploads).toBe(1);
  f.uploads = 0; f.calls = []; f.closed = ["sibling"];
  const refused = await put();
  expect(refused.status).toBe(422); expect(await refused.json()).toEqual({ error: "page" }); expect(f.uploads).toBe(0);
  expect(rejection.write).toHaveBeenCalledExactlyOnceWith({ p_parent: "family", p_id: id, p_reason: "page" });
});

it("a new photo of a page whose photo the check refused replaces it, however it was taken (F5)", async () => {
  f.identify = ["duplicate", "identified"];
  f.held = { id: "old", printed_revision: "r1", sent_at: null }; f.calibration = { state: "refused", printed_revision: "r1" };
  expect((await put()).status).toBe(200);
  expect(f.deleted).toEqual(["old"]);
  expect(f.calls).toEqual(["start_scan_photo", "identify_scan_photo", "stage_scan_retake", "commit_scan_retake"]);
  expect(f.uploads).toBe(1);
  expect(f.cleaned).toEqual(["old"]);
});

it.each(["refused", "review"])("keeps a saved photo when the replacement has a %s placement result", async (result) => {
  f.identify = "duplicate";
  f.held = { id: "old", child_id: "child", printed_revision: "r1", sent_at: null };
  f.calibration = { state: "refused", printed_revision: "r1" };
  later.retake = result === "refused" ? "refused" : "ready";
  later.retakeOriginal = result === "review";
  const answer = await put();
  expect(answer.status).toBe(422);
  expect(await answer.json()).toEqual({ error: "flat", kept: { photoId: "old", child: "child", pageId: "page", workbookId: "book", book: 2, pageNumber: 24 } });
  expect(f.deleted).toEqual([]);
  expect(f.cleaned).toEqual([id]);
  expect(f.uploads).toBe(0);
  expect(f.calls).not.toContain("stage_scan_retake");
});

it("retains the second QR-matched refusal for opt-in review when the flag is on", async () => {
  vi.stubEnv("SCAN_MANUAL_REVIEW_ENABLED", "on");
  f.identify = "duplicate";
  f.held = { id: "old", child_id: "child", printed_revision: "r1", sent_at: null };
  f.calibration = { state: "refused", printed_revision: "r1" };
  later.retake = "refused";
  const response = await put();
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: "flat", kept: { photoId: "old", child: "child", pageId: "page", workbookId: "book", book: 2, pageNumber: 24 } });
  expect(f.uploads).toBe(1);
  expect(f.calls).toContain("retain_scan_manual_review");
  expect(f.calls).not.toContain("commit_scan_retake");
  expect(f.deleted).toEqual([]);
  expect(f.cleaned).toEqual([]);
});

it("keeps a page's photo that is ready, still being checked, of another printing or sent: the new photo is a duplicate (F5)", async () => {
  for (const [held, calibration] of [
    [{ id: "old", printed_revision: "r1", sent_at: null }, { state: "ready", printed_revision: "r1" }],
    [{ id: "old", printed_revision: "r1", sent_at: null }, { state: "running", printed_revision: "r1" }],
    [{ id: "old", printed_revision: "r1", sent_at: null }, null],
    [{ id: "old", printed_revision: "r1", sent_at: null }, { state: "refused", printed_revision: "r0" }],
    [{ id: "old", printed_revision: "r1", sent_at: "2026-11-05T12:00:00Z" }, { state: "refused", printed_revision: "r1" }],
  ] as const) {
    f.identify = "duplicate"; f.held = { ...held }; f.calibration = calibration && { ...calibration }; f.uploads = 0;
    const answer = await put();
    expect(answer.status).toBe(422); expect(await answer.json()).toMatchObject({ error: "duplicate", page: 24 });
    expect(f.deleted).toEqual([]); expect(f.uploads).toBe(0);
  }
});

it("a new photo of a sent page whose marking found every answer blank replaces it once stored (scan edge sweep, 2026-11-14)", async () => {
  f.identify = "duplicate";
  f.held = { id: "old", printed_revision: "r1", sent_at: "2026-11-05T12:00:00Z" }; f.job = { state: "finished", blocked_reason: "unfinished" };
  expect((await put()).status).toBe(200);
  expect(f.calls).toEqual(["start_scan_photo", "identify_scan_photo", "stage_scan_retake", "commit_scan_retake"]);
  expect(f.uploads).toBe(1); expect(f.deleted).toEqual([]); expect(f.cleaned).toEqual(["old"]);
});

it("an unfinished page keeps its photo when the new upload is lost or the swap refuses", async () => {
  f.identify = "duplicate"; f.held = { id: "old", printed_revision: "r1", sent_at: "2026-11-05T12:00:00Z" }; f.job = { state: "finished", blocked_reason: "unfinished" };
  f.swap = "duplicate";
  expect((await put()).status).toBe(422);
  expect(f.deleted).toEqual([]); expect(f.cleaned).not.toContain("old");
  f.calls = []; f.cleaned = []; f.swap = "pending"; f.uploads = 0; f.storageFails = 1;
  f.uploads = 1;
  expect((await put()).status).toBe(503);
  expect(f.calls).not.toContain("commit_scan_retake"); expect(f.cleaned).toEqual([]);
});

it("keeps a sent page that is marked, being marked or could not be marked: the new photo is a duplicate", async () => {
  for (const job of [null, { state: "finished", blocked_reason: null }, { state: "finished", blocked_reason: "attempts" }, { state: "queued", blocked_reason: "unfinished" }, { state: "running", blocked_reason: null }]) {
    f.identify = "duplicate"; f.held = { id: "old", printed_revision: "r1", sent_at: "2026-11-05T12:00:00Z" }; f.job = job; f.uploads = 0;
    const answer = await put();
    expect(answer.status).toBe(422); expect(f.deleted).toEqual([]); expect(f.uploads).toBe(0);
    expect(f.calls).not.toContain("commit_scan_retake");
  }
});

const putReplacing = (replace: string) => PUT(new Request(`https://unicalearning.com/api/account/scans/${id}?replace=${replace}`, { method: "PUT", headers: { Origin: "https://unicalearning.com" }, body: new Uint8Array([1]) }), { params: Promise.resolve({ id }) });

it.each(["refused", "ready"])("allows an identified review photo to replace only a refusal, with an earlier %s photo", async (state) => {
  const old = "88888888-8888-4888-8888-888888888888";
  f.identify = "duplicate";
  f.held = { id: old, printed_revision: "r1", sent_at: null };
  f.calibration = { state, printed_revision: "r1" };
  later.retake = "identified";
  const answer = await putReplacing(old);
  expect(answer.status).toBe(state === "refused" ? 200 : 422);
  expect(f.calls.includes("commit_scan_retake")).toBe(state === "refused");
  expect(f.cleaned).toEqual([state === "refused" ? old : id]);
});
it("names the page of a duplicate, and the photo it may replace only when that one is ready and not sent (#4)", async () => {
  f.identify = "duplicate"; f.held = { id: "old", printed_revision: "r1", sent_at: null }; f.calibration = { state: "ready", printed_revision: "r1" };
  let r = await put();
  expect(r.status).toBe(422); expect(await r.json()).toEqual({ error: "duplicate", page: 24, replaceable: "old" });
  expect(f.deleted).toEqual([]);
  f.held = { id: "old", printed_revision: "r1", sent_at: "2026-11-14T10:00:00Z" };
  r = await put();
  expect(await r.json()).toEqual({ error: "duplicate", page: 24 });
});
it("names the page when the photo the parent chose instead of a ready one cannot be lined up, and keeps the ready one", async () => {
  const old = "00000000-0000-4000-8000-0000000000aa";
  f.identify = "duplicate"; f.held = { id: old, child_id: "child", printed_revision: "r1", sent_at: null }; f.calibration = { state: "ready", printed_revision: "r1" };
  later.retake = "refused";
  const answer = await putReplacing(old);
  expect(answer.status).toBe(422);
  expect(await answer.json()).toEqual({ error: "flat", kept: { photoId: old, child: "child", pageId: "page", workbookId: "book", book: 2, pageNumber: 24 } });
  expect(f.deleted).toEqual([]);
});
it("replaces the page's ready photo, not sent, only when the parent chose this photo instead of it (#4)", async () => {
  f.identify = ["duplicate", "identified"]; f.held = { id: "old", printed_revision: "r1", sent_at: null }; f.calibration = { state: "ready", printed_revision: "r1" };
  expect((await putReplacing("00000000-0000-4000-8000-0000000000aa")).status).toBe(422);
  expect(f.deleted).toEqual([]);
  f.identify = ["duplicate", "identified"]; f.held = { id: "00000000-0000-4000-8000-0000000000aa", printed_revision: "r1", sent_at: null };
  expect((await putReplacing("00000000-0000-4000-8000-0000000000aa")).status).toBe(200);
  expect(f.deleted).toEqual(["00000000-0000-4000-8000-0000000000aa"]);
  f.deleted = []; f.identify = ["duplicate", "identified"]; f.held = { id: "00000000-0000-4000-8000-0000000000aa", printed_revision: "r1", sent_at: "2026-11-14T10:00:00Z" };
  expect((await putReplacing("00000000-0000-4000-8000-0000000000aa")).status).toBe(422);
  expect(f.deleted).toEqual([]);
});

it("keeps the old photo when the locked swap finds it sent or in marking meanwhile, for a retake and for Use this new photo instead (review of #981)", async () => {
  f.keep = true;
  f.identify = ["duplicate", "identified"]; f.held = { id: "old", printed_revision: "r1", sent_at: null }; f.calibration = { state: "refused", printed_revision: "r1" };
  expect((await put()).status).toBe(422);
  f.identify = ["duplicate", "identified"]; f.held = { id: "00000000-0000-4000-8000-0000000000aa", printed_revision: "r1", sent_at: null }; f.calibration = { state: "ready", printed_revision: "r1" };
  expect((await putReplacing("00000000-0000-4000-8000-0000000000aa")).status).toBe(422);
  expect(f.deleted).toEqual([]);
  expect(f.calls.filter((c) => c === "commit_scan_retake")).toHaveLength(2);
});

it("emits an upload only after committed finish, and no new upload on an already stored retry", async () => {
  const observer = vi.fn(); setProductObserver(observer);
  expect((await put()).status).toBe(200);
  expect(observer).toHaveBeenCalledExactlyOnceWith({ code: "scan.upload_committed", attributes: { photoId: id, count: 1 } });
  f.start = "pending";
  expect((await put()).status).toBe(200);
  expect(observer).toHaveBeenCalledOnce();
});
it("reports swallowed background crop failure while the upload stays committed", async () => {
  const observer = vi.fn(); setProductObserver(observer); later.fail = true;
  expect((await put()).status).toBe(200);
  await later.tasks[0]();
  expect(observer).toHaveBeenCalledWith({ code: "scan.check_failed", attributes: { photoId: id } });
  expect(observer.mock.calls.filter(([e]) => e.code === "scan.upload_committed")).toHaveLength(1);
});

it.each([
  ["qr", "qr", "qr"], ["size", "size", "size"], ["image", "image", "image"], ["flat", "flat", "flat"],
  ["unavailable", "unavailable", "image"], ["synthetic internal detail", "unexpected", "image"],
])("stores an upload processing refusal for %s and keeps the response code", async (error, reason, responseCode) => {
  const observer = vi.fn(); setProductObserver(observer);
  f.normalize = false; f.refuse = error;
  const response = await put();
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: responseCode });
  expect(rejection.write).toHaveBeenCalledExactlyOnceWith({ p_parent: "family", p_id: id, p_reason: reason });
  expect(observer).toHaveBeenCalledWith({ code: "scan.upload_refused", attributes: { photoId: id, reason } });
  expect(f.cleaned).toEqual([id]);
});

it.each(["page", "duplicate", "refused", "expired"])("stores the page binding refusal %s", async (reason) => {
  f.identify = reason;
  expect((await put()).status).toBe(422);
  expect(rejection.write).toHaveBeenCalledExactlyOnceWith({ p_parent: "family", p_id: id, p_reason: reason });
});

it.each([
  { step: "start", state: "busy", reason: "busy" },
  { step: "identify", state: "duplicate", reason: "duplicate" },
  { step: "child access", state: "page", reason: "page" },
  { step: "finish", state: "expired", reason: "expired" },
  { step: "exception", state: "unavailable", reason: "unexpected" },
])("records the second spread photo's refusal at $step", async ({ step, state, reason }) => {
  const observer = vi.fn(); setProductObserver(observer);
  f.spread = true;
  if (step === "start") rejection.spreadStart = state;
  if (step === "identify") f.identify = ["identified", state];
  if (step === "child access") { f.filed = ["child", "sibling"]; f.closed = ["sibling"]; }
  if (step === "finish") rejection.spreadFinish = state;
  if (step === "exception") rejection.throwOnIdentify = true;
  const response = await put();
  expect(response.status).toBe(200);
  const { spread } = await response.json();
  expect(spread).toMatchObject({ state });
  expect(rejection.write).toHaveBeenCalledExactlyOnceWith({ p_parent: "family", p_id: spread.id, p_reason: reason });
  expect(observer).toHaveBeenCalledWith({ code: "scan.upload_refused", attributes: { photoId: spread.id, reason } });
  expect(f.cleaned).toEqual([spread.id]);
});

it.each(["PGRST202", "42501"])("preserves the reject response and cleanup when the new RPC returns %s", async (code) => {
  rejection.write.mockReturnValue({ data: null, error: { code } });
  f.normalize = false;
  const response = await put();
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: "qr" });
  expect(f.cleaned).toEqual([id]);
  if (code === "PGRST202") {
    expect(rejection.legacy).toHaveBeenCalledExactlyOnceWith({ p_parent: "family", p_id: id, p_action: "reject" });
  } else {
    expect(rejection.legacy).not.toHaveBeenCalled();
  }
});
