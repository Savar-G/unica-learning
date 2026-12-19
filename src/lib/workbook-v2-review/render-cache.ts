import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { Side } from "@/lib/workbook-v2/contract";
import { printedMathPages } from "@/lib/workbook-v2/layout/printed-maths";
import { fitDrawnWorkbookPages } from "@/lib/workbook-v2/layout/row-fit";
import { RenderError, type Renderer } from "@/lib/workbook-v2/renderer";
import { planFiles, REVIEW_SEEDS, REVIEW_SIDES, type ReviewPlan, type ReviewSeed } from "./render-plan";

export const RENDER_BUCKET = "bank-sheet-renders";
export const IMAGE_URL_SECONDS = 600;
// External (HTTP caching): Cache-Control max-age is measured from fetch time rather than signed-URL issuance, so no-store is required.
export const IMAGE_CACHE_CONTROL = "private, no-store, max-age=0";

export interface CachedFile { name: string; bytes: number }

export interface RenderCache {
  list(key: string): Promise<CachedFile[]>;
  put(key: string, name: string, png: Uint8Array): Promise<void>;
  links(key: string, names: readonly string[]): Promise<string[]>;
}

export function memoryRenderCache(): RenderCache & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    async list(key) { return [...files].filter(([path]) => path.startsWith(`${key}/`)).map(([path, png]) => ({ name: path.slice(key.length + 1), bytes: png.length })); },
    async put(key, name, png) { if (!files.has(`${key}/${name}`)) files.set(`${key}/${name}`, Uint8Array.from(png)); },
    async links(key, names) {
      return names.map((name) => {
        const png = files.get(`${key}/${name}`);
        if (!png) throw new Error(`render cache: ${key}/${name} is not stored`);
        return `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
      });
    },
  };
}

export function supabaseRenderCache(db: SupabaseClient<Database>): RenderCache {
  const bucket = () => db.storage.from(RENDER_BUCKET);
  return {
    async list(key) {
      const { data, error } = await bucket().list(key, { limit: 100 });
      if (error) throw new Error(`render cache list: ${error.message}`);
      return data.filter((f) => f.id !== null).map((f) => ({ name: f.name, bytes: Number((f.metadata as { size?: unknown } | null)?.size ?? 0) }));
    },
    async put(key, name, png) {
      const { error } = await bucket().upload(`${key}/${name}`, png, { contentType: "image/png", upsert: false, cacheControl: "0", headers: { "cache-control": IMAGE_CACHE_CONTROL } });
      if (error && !/exists|duplicate/i.test(error.message)) throw new Error(`render cache put: ${error.message}`);
    },
    async links(key, names) {
      const { data, error } = await bucket().createSignedUrls(names.map((name) => `${key}/${name}`), IMAGE_URL_SECONDS);
      if (error) throw new Error(`render cache links: ${error.message}`);
      return names.map((name, i) => {
        const link = data[i]?.signedUrl;
        if (!link) throw new Error(`render cache links: no link for ${name}`);
        return link;
      });
    },
  };
}

export interface DrawnPage { seed: ReviewSeed; side: Side; faceId?: string; url: string; bytes: number }

export interface DrawnReview {
  cache: "hit" | "miss" | "none";
  pages: DrawnPage[];
  supplementalFaceIds?: readonly string[];
  problem: string | null;
  ms: { cache: number; render: number; store: number; sign: number };
}

export const allPagesShown = (drawn: DrawnReview): boolean =>
  drawn.problem === null && [undefined, ...(drawn.supplementalFaceIds ?? [])].every((faceId) =>
    REVIEW_SEEDS.every((seed) => REVIEW_SIDES.every((side) =>
      drawn.pages.some((p) => p.seed === seed && p.side === side && p.faceId === faceId && Boolean(p.url)))));

const why = (error: unknown): string => (error instanceof RenderError || error instanceof Error ? error.message : String(error));

export async function drawReview(plan: ReviewPlan, cache: RenderCache, renderer: () => Promise<Renderer>, now: () => number): Promise<DrawnReview> {
  const ms = { cache: 0, render: 0, store: 0, sign: 0 };
  const key = plan.renderKey;
  if (!key) return { cache: "none", pages: [], problem: null, ms };
  const files = planFiles(plan);
  const supplementalFaceIds = [...new Set(files.flatMap(({ faceId }) => faceId ? [faceId] : []))];
  const step = async <T>(part: keyof typeof ms, work: () => Promise<T>): Promise<T> => {
    const start = now();
    try { return await work(); } finally { ms[part] += now() - start; }
  };
  let state: DrawnReview["cache"] = "none";
  try {
    const stored = new Map((await step("cache", () => cache.list(key))).map((f) => [f.name, f.bytes]));
    state = "hit";
    if (files.some((f) => !stored.has(f.name))) {
      state = "miss";
      const pages = plan.seeds.flatMap((s) => (s.ok ? [...s.pages, ...(s.supplemental ?? []).flatMap((f) => f.pages)] : []));
      const images = await step("render", async () => {
        const opened = await renderer();
        const fitted = await fitDrawnWorkbookPages(opened, pages);
        return opened.images(printedMathPages(fitted));
      });
      if (images.length !== files.length) return { cache: "miss", pages: [], problem: `The renderer drew ${images.length} pages for ${files.length}.`, ms };
      await step("store", () => Promise.all(files.map((f, i) => cache.put(key, f.name, images[i]))));
      files.forEach((f, i) => stored.set(f.name, images[i].length));
    }
    const links = await step("sign", () => cache.links(key, files.map((f) => f.name)));
    return { cache: state, pages: files.map((f, i) => ({ seed: f.seed, side: f.side, ...(f.faceId && { faceId: f.faceId }), url: links[i], bytes: stored.get(f.name) ?? 0 })), ...(supplementalFaceIds.length && { supplementalFaceIds }), problem: null, ms };
  } catch (error) {
    return { cache: state, pages: [], problem: `The pages could not be drawn here: ${why(error)}`, ms };
  }
}
