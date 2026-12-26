import type { ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import jsQR from "jsqr";
import puppeteer from "puppeteer-core";
import sharp from "sharp";
import type { MeasuredElement, PrintEngine, PrintJob, PrintOutput, TrialPrintEngine } from "@/lib/workbook-render";

const MAC_BROWSERS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
];

export async function findChromium(): Promise<{ executablePath: string; args: string[] } | null> {
  if (process.env.VITEST === "true" && process.env.NODE_ENV !== "production" && process.env.SKIP_CHROMIUM_TESTS === "1") return null;
  if (process.env.CHROMIUM_PATH) return { executablePath: process.env.CHROMIUM_PATH, args: [] };
  if (process.platform === "linux") {
    const chromium = (await import("@sparticuz/chromium")).default;
    return { executablePath: await chromium.executablePath(), args: chromium.args };
  }
  const local = MAC_BROWSERS.find((p) => existsSync(p));
  return local ? { executablePath: local, args: [] } : null;
}

// External (esbuild / Next.js): pass a raw string to page.evaluate so bundlers cannot inject helper wrappers (e.g., __name) absent in the browser context.
const MEASURE = `(() => { const ids = new Map(); const found = [...document.querySelectorAll("[data-sheet]")].flatMap((sheet, i) => {
  const origin = sheet.getBoundingClientRect();
  const opts = { checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true };
  const alpha = (c) => { const m = /^rgba\((.+)\)$/.exec(c); return m ? parseFloat(m[1].split(",")[3]) : 1; };
  const shows = (p, el) => {
    if (!p.checkVisibility(opts)) return false;
    const cs = getComputedStyle(p);
    if (!(alpha(cs.color) > 0 && alpha(cs.webkitTextFillColor) > 0)) return false;
    for (let a = p; a; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.filter !== "none" || s.clipPath !== "none" || s.maskImage !== "none" || s.webkitMaskImage !== "none") return false;
      if (a === el) return true;
    }
    return false;
  };
  // A text's baseline: its line box's top plus its font's ascent (the line box Chromium gives a text is the font's
  // ascent and descent).
  const ctx = document.createElement("canvas").getContext("2d");
  const ascents = new Map();
  const ascent = (css) => {
    if (!ascents.has(css)) { ctx.font = css; ascents.set(css, ctx.measureText("Hg").fontBoundingBoxAscent); }
    return ascents.get(css);
  };
  const fontOf = (p) => {
    const s = getComputedStyle(p);
    return { css: s.fontStyle + " " + s.fontWeight + " " + s.fontSize + " " + s.fontFamily, key: s.fontFamily.split(",")[0].replace(/"/g, "") + " " + s.fontWeight + " " + s.fontSize };
  };
  // The part of a line that no box clips: its rect cut by every box that clips it, up to the sheet.
  const visibleRect = (p, q) => {
    let l = q.left, t = q.top, r = q.right, b = q.bottom;
    for (let a = p; a && a !== sheet.parentElement; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowX === "visible" && s.overflowY === "visible") continue;
      const c = a.getBoundingClientRect();
      l = Math.max(l, c.left); t = Math.max(t, c.top); r = Math.min(r, c.right); b = Math.min(b, c.bottom);
    }
    return { l, t, r, b };
  };
  const unclipped = (p, q) => {
    const { l, t, r, b } = visibleRect(p, q);
    return r > l && b > t ? ((r - l) * (b - t)) / (q.width * q.height) : 0;
  };
  // How many pixels of a line each box edge cuts off (the whole line when nothing of it shows).
  const cutOf = (p, q) => {
    const { l, t, r, b } = visibleRect(p, q);
    if (!(r > l && b > t)) return { top: q.height, bottom: q.height, left: q.width, right: q.width };
    return { top: t - q.top, bottom: q.bottom - b, left: l - q.left, right: q.right - r };
  };
  return [sheet, ...sheet.querySelectorAll("[data-measure]")].map((el) => {
    const r = el.getBoundingClientRect();
    const runs = [];
    let firstLine, font, clip;
    if (el !== sheet) {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        if (!t.data.trim()) continue;
        if (!ids.has(t)) ids.set(t, ids.size);
        const node = ids.get(t);
        const css = shows(t.parentElement, el);
        const range = document.createRange();
        range.selectNodeContents(t);
        const rects = [...range.getClientRects()].filter((q) => q.width > 0 && q.height > 0);
        if (!rects.length) runs.push({ node, css: false, x: 0, y: 0, width: 0, height: 0, unclipped: 0 });
        for (const q of rects) {
          runs.push({ node, css, x: q.left - origin.left, y: q.top - origin.top, width: q.width, height: q.height, unclipped: unclipped(t.parentElement, q) });
          if (css) {
            const c = cutOf(t.parentElement, q);
            clip = clip ? { top: Math.max(clip.top, c.top), bottom: Math.max(clip.bottom, c.bottom), left: Math.max(clip.left, c.left), right: Math.max(clip.right, c.right) } : c;
          }
        }
        if (!firstLine && rects.length) {
          const q = rects[0];
          const f = fontOf(t.parentElement);
          font = f.key;
          firstLine = { x: q.left - origin.left, y: q.top - origin.top, width: q.width, height: q.height, baseline: q.top - origin.top + ascent(f.css) };
        }
      }
    }
    return {
      sheet: i, name: el.getAttribute("data-measure"), text: (el.textContent || "").trim().slice(0, 200),
      visible: r.width > 0 && r.height > 0 && el.checkVisibility(opts),
      x: r.left - origin.left, y: r.top - origin.top, width: r.width, height: r.height,
      clientWidth: el.clientWidth, clientHeight: el.clientHeight, scrollWidth: el.scrollWidth, scrollHeight: el.scrollHeight,
      runs,
      ...(firstLine ? { firstLine, font, clip: clip ?? { top: 0, bottom: 0, left: 0, right: 0 } } : {}),
    };
  });
});
window.__inkNodes = [...ids.keys()];
return found; })()`;

const SPREADS = `[...document.querySelectorAll("[data-sheet]")].map((sheet) => [sheet, ...sheet.querySelectorAll("*")].some((e) => {
  const s = getComputedStyle(e);
  return s.textShadow !== "none" || s.filter !== "none" || s.backdropFilter !== "none" || (s.webkitBoxReflect || "none") !== "none";
}))`;

const INK_SPANS = `window.__inkNodes.map((t, node) => {
  const span = document.createElement("span");
  span.setAttribute("data-ink", String(node));
  t.parentNode.insertBefore(span, t);
  span.appendChild(t);
  const origin = span.closest("[data-sheet]").getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(t);
  return [...range.getClientRects()].filter((q) => q.width > 0 && q.height > 0)
    .map((q) => ({ x: q.left - origin.left, y: q.top - origin.top, width: q.width, height: q.height }));
})`;

type Run = { node: number; css: boolean; x: number; y: number; width: number; height: number; unclipped: number };
type Rect = { x: number; y: number; width: number; height: number };

const overlap = (a: Rect, b: Rect, pad: number) => a.x - pad < b.x + b.width && b.x < a.x + a.width + pad
  && a.y - pad < b.y + b.height && b.y < a.y + a.height + pad;

function inkSets(pieces: ReadonlyMap<number, readonly Rect[]>, alone: boolean): number[][] {
  const near = (a: readonly Rect[], b: readonly Rect[]) => a.some((p) => b.some((q) => overlap(p, q, p.height) || overlap(q, p, q.height)));
  const sets: number[][] = [];
  for (const [node, lines] of pieces) {
    const set = alone ? undefined : sets.find((s) => s.every((other) => !near(lines, pieces.get(other)!)));
    if (set) set.push(node);
    else sets.push([node]);
  }
  return sets;
}

function clearInkSet(pieces: ReadonlyMap<number, readonly Rect[]>, alone: boolean): number[][] {
  if (alone) return inkSets(pieces, true);
  const clear = [...pieces].filter(([node, lines]) => [...pieces].every(([other, rects]) => other === node || !lines.some((a) => rects.some((b) => overlap(a, b, 1)))));
  return clear.length ? [clear.map(([node]) => node)] : [];
}

type Grey = { data: Uint8Array; width: number; height: number };

async function grey(png: Uint8Array): Promise<Grey> {
  const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function crop(r: { x: number; y: number; width: number; height: number }, scale: number, size: { width: number; height: number }, pad = 0) {
  const left = Math.max(0, Math.floor((r.x - pad) * scale));
  const top = Math.max(0, Math.floor((r.y - pad) * scale));
  const right = Math.min(size.width, Math.ceil((r.x + r.width + pad) * scale));
  const bottom = Math.min(size.height, Math.ceil((r.y + r.height + pad) * scale));
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null;
}

const LINE_MIN = 8;
const UNCLIPPED_MIN = 0.85;
const INK = 64;
const INK_MIN = 0.02;

function inked(r: Rect, withText: Grey, withoutText: Grey, scale: number): boolean {
  const c = crop(r, scale, withText);
  if (!c) return false;
  let ink = 0;
  for (let y = c.top; y < c.top + c.height; y++) {
    for (let x = c.left; x < c.left + c.width; x++) {
      const at = y * withText.width + x;
      if (Math.abs(withText.data[at] - withoutText.data[at]) >= INK) ink++;
    }
  }
  return ink >= INK_MIN * c.width * c.height;
}

const textPrinted = (runs: Run[], inkedLines: ReadonlySet<string>) => runs.length > 0
  && runs.every((r) => r.css && r.height >= LINE_MIN && r.unclipped >= UNCLIPPED_MIN && inkedLines.has(lineKey(r)));

const lineKey = (r: Rect & { node: number }) => `${r.node}:${r.x}:${r.y}:${r.width}:${r.height}`;
const sameRect = (a: Rect, b: Rect | undefined) => !!b && (["x", "y", "width", "height"] as const).every((k) => Math.abs(a[k] - b[k]) <= 0.01);

const SHEET_TOPS = `[...document.querySelectorAll("[data-sheet]")].map((s) => s.getBoundingClientRect().top + window.scrollY)`;

async function readQr(png: Uint8Array, at: Pick<MeasuredElement, "x" | "y" | "width" | "height"> | undefined, scale: number): Promise<string | null> {
  if (!at) return null;
  const c = crop(at, scale, pngSize(png), 24);
  if (!c) return null;
  const { data, info } = await sharp(png).extract(c).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), info.width, info.height)?.data ?? null;
}

function pngSize(png: Uint8Array): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

// External (Chromium / Skia PDF): emits PDF page objects uncompressed, allowing byte-level counting of /Type /Page.
const pdfPageCount = (pdf: Uint8Array) => new TextDecoder("latin1").decode(pdf).match(/\/Type\s*\/Page\b/g)?.length ?? 0;

export function browserStartPlan(env: Record<string, string | undefined> = process.env): { timeoutMs: number; waitsMs: number[] } {
  return env.VERCEL ? { timeoutMs: 30_000, waitsMs: [0] } : { timeoutMs: 120_000, waitsMs: [0, 5_000, 15_000] };
}

export async function startBrowser<T>(start: () => Promise<T>, waitsMs: number[], wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)), signal?: AbortSignal): Promise<T> {
  let failure: unknown = new Error("print engine: Chromium did not start");
  for (const [i, ms] of waitsMs.entries()) {
    if (ms > 0) await wait(ms);
    signal?.throwIfAborted();
    try {
      return await start();
    } catch (e) {
      if (signal?.aborted) throw e;
      failure = e;
      console.warn(`print engine: Chromium did not start (try ${i + 1} of ${waitsMs.length}): ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    }
  }
  throw failure;
}

export function stoppableStart<T extends { close(): Promise<void> }>(start: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return start();
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) { stop(); return; }
    signal.addEventListener("abort", stop, { once: true });
    start().then(
      (browser) => {
        signal.removeEventListener("abort", stop);
        if (signal.aborted) void browser.close().catch(() => undefined);
        resolve(browser);
      },
      (e) => { signal.removeEventListener("abort", stop); reject(e); },
    );
  });
}

type Browser = Awaited<ReturnType<typeof puppeteer.launch>>;
type BrowserPage = Awaited<ReturnType<Browser["newPage"]>>;

async function loadJob(page: BrowserPage, job: PrintJob, timeoutMs: number) {
  await page.setViewport({ width: job.page.width, height: job.page.height, deviceScaleFactor: job.scale });
  await page.emulateMediaType("print");
  await page.setContent(job.html, { waitUntil: "load", timeout: timeoutMs });
}

async function measureSheets(page: BrowserPage, job: PrintJob) {
  await page.evaluate("document.fonts.ready.then(() => true)");
  const found = await page.evaluate(MEASURE) as (Omit<MeasuredElement, "textPrinted"> & { runs: Run[] })[];
  const tops = await page.evaluate(SHEET_TOPS) as number[];
  if (tops.length !== job.sheets) throw new Error(`print engine: ${tops.length} sheets for ${job.sheets}`);
  return { found, tops };
}

async function printWithPage(page: BrowserPage, job: PrintJob, timeoutMs: number, setsToHide = inkSets): Promise<PrintOutput> {
  await loadJob(page, job, timeoutMs);
  const { found, tops } = await measureSheets(page, job);
  const shoot = (top: number) => page.screenshot({
    type: "png", captureBeyondViewport: true, clip: { x: 0, y: top, width: job.page.width, height: job.page.height },
  });
  const images = [];
  for (const [i, top] of tops.entries()) {
    const png = await shoot(top);
    const qr = found.find((m) => m.sheet === i && m.name === "qr");
    images.push({ png, ...pngSize(png), qrText: await readQr(png, qr, job.scale) });
  }
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });

  const spreads = await page.evaluate(SPREADS) as boolean[];
  const lines = new Map<number, Map<string, Rect>>();
  for (const m of found) {
    for (const { node, x, y, width, height } of m.runs) {
      if (!lines.has(node)) lines.set(node, new Map());
      if (width > 0) lines.get(node)!.set(lineKey({ node, x, y, width, height }), { x, y, width, height });
    }
  }
  const after = await page.evaluate(INK_SPANS) as Rect[][];
  for (const [node, rs] of lines) {
    if (![...rs.values()].every((r, i) => sameRect(r, after[node][i])) || rs.size !== after[node].length) {
      throw new Error(`print engine: text moved when put in a span for the ink check (piece ${node})`);
    }
  }
  const hide = await page.addStyleTag({ content: "/* ink check */" });
  const inkedLines = new Set<string>();
  for (const [i, top] of tops.entries()) {
    const pieces = new Map([...lines]
      .filter(([node]) => found.some((m) => m.sheet === i && m.runs.some((r) => r.node === node)))
      .map(([node, rs]) => [node, [...rs.values()]]));
    if (!pieces.size) continue;
    const withText = await grey(images[i].png);
    for (const set of setsToHide(pieces, spreads[i])) {
      await hide.evaluate((el, css) => { el.textContent = css; }, `${set.map((n) => `[data-ink="${n}"]`).join(",")}{opacity:0!important}`);
      const withoutText = await grey(await shoot(top));
      for (const node of set) {
        for (const r of pieces.get(node)!) if (inked(r, withText, withoutText, job.scale)) inkedLines.add(lineKey({ ...r, node }));
      }
    }
  }
  const measured = found.map(({ runs, ...m }) => ({ ...m, textPrinted: textPrinted(runs, inkedLines) }));
  return { pdf, pdfPages: pdfPageCount(pdf), images, measured };
}

async function stopBrowser(browser: Browser): Promise<void> {
  const proc = browser.process();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      browser.close().catch(() => undefined),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, 3_000); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (proc && proc.exitCode === null) {
      try { proc.kill("SIGKILL"); } catch { }
    }
  }
}

const TRIAL_FAILURES = 2;
const TRIALS_PER_BROWSER = 400;
const TRIAL_TIMEOUT_MS = 30_000;

const QR_LINKS = `[...document.querySelectorAll("[data-sheet]")].map((s) => s.querySelector('[data-measure="qr"]')?.getAttribute("data-qr-link") ?? null)`;

type TrialTab = { browser: Browser; page: BrowserPage };

interface TrialOptions {
  timeoutMs?: number;
  onBrowser?(process: ChildProcess | null): void;
}

async function measureTrial(page: BrowserPage, job: PrintJob, timeoutMs: number): Promise<PrintOutput> {
  await loadJob(page, job, timeoutMs);
  const { found } = await measureSheets(page, job);
  const links = await page.evaluate(QR_LINKS) as (string | null)[];
  const everyLine = new Set(found.flatMap((m) => m.runs.map(lineKey)));
  return {
    pdf: new Uint8Array(), pdfPages: job.sheets,
    images: links.map((qrText) => ({ png: new Uint8Array(), width: Math.round(job.page.width * job.scale), height: Math.round(job.page.height * job.scale), qrText })),
    measured: found.map(({ runs, ...m }) => ({ ...m, textPrinted: textPrinted(runs, everyLine) })),
  };
}

async function inTime<T>(page: BrowserPage, timeoutMs: number, work: () => Promise<T>): Promise<T> {
  let give!: (e: Error) => void;
  const stopped = new Promise<never>((_, reject) => { give = reject; });
  const timer = setTimeout(() => give(new Error(`print engine: a trial page took over ${timeoutMs} ms`)), timeoutMs);
  page.on("error", give);
  try {
    return await Promise.race([work(), stopped]);
  } finally {
    clearTimeout(timer);
    page.off("error", give);
  }
}

function trialPrintEngine(print: PrintEngine["print"], { timeoutMs = TRIAL_TIMEOUT_MS, onBrowser }: TrialOptions): TrialPrintEngine {
  let tab: TrialTab | null = null;
  let failures = 0;
  let used = 0;
  let turn: Promise<unknown> = Promise.resolve();
  const known = new Map<string, PrintOutput>();

  const close = async () => {
    const was = tab;
    tab = null;
    if (was) await stopBrowser(was.browser);
  };

  const start = async (signal?: AbortSignal): Promise<TrialTab> => {
    const chromium = await findChromium();
    if (!chromium) throw new Error("print engine: no Chromium here; set CHROMIUM_PATH");
    const browser = await stoppableStart(() => puppeteer.launch({ ...chromium, headless: true, timeout: timeoutMs, signal }), signal);
    onBrowser?.(browser.process());
    try {
      return { browser, page: await browser.newPage() };
    } catch (e) {
      await stopBrowser(browser);
      throw e;
    }
  };

  const inTab = async (job: PrintJob, work: (page: BrowserPage) => Promise<PrintOutput>): Promise<PrintOutput> => {
    while (failures < TRIAL_FAILURES) {
      try {
        if (used >= TRIALS_PER_BROWSER) await close();
        if (!tab) {
          tab = await start(job.signal);
          used = 0;
        }
        used++;
        const { page } = tab;
        return await inTime(page, timeoutMs, () => work(page));
      } catch (e) {
        await close();
        if (job.signal?.aborted) throw e;
        failures++;
        console.warn(`print engine: a trial page failed (${failures} of ${TRIAL_FAILURES}): ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      }
    }
    return print(job);
  };

  const inTurn = (job: PrintJob, work: () => Promise<PrintOutput>) => {
    const mine = turn.then(() => {
      job.signal?.throwIfAborted();
      return work();
    });
    turn = mine.catch(() => undefined);
    return mine;
  };

  return {
    close,
    print: (job) => inTurn(job, async () => {
      const key = createHash("sha256").update(job.html).digest("hex");
      return known.get(key) ?? await inTab(job, async (page) => {
        const output = await measureTrial(page, job, timeoutMs);
        known.set(key, output);
        return output;
      });
    }),
    printInked: (job) => inTurn(job, () => inTab(job, (page) => printWithPage(page, job, timeoutMs, clearInkSet))),
  };
}

export function chromiumPrintEngine(o: { trials?: TrialOptions } = {}): PrintEngine {
  const engine: PrintEngine = {
    trials: () => trialPrintEngine((job) => engine.print(job), o.trials ?? {}),
    async print(job) {
      job.signal?.throwIfAborted();
      const chromium = await findChromium();
      if (!chromium) throw new Error("print engine: no Chromium here; set CHROMIUM_PATH");
      const { timeoutMs, waitsMs } = browserStartPlan();
      const wait = (ms: number) => new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms);
        job.signal?.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
      });
      const browser = await startBrowser(() => stoppableStart(() => puppeteer.launch({ ...chromium, headless: true, timeout: timeoutMs, signal: job.signal }), job.signal), waitsMs, wait, job.signal);
      try {
        job.signal?.throwIfAborted();
        const page = await browser.newPage();
        return await printWithPage(page, job, timeoutMs);
      } finally {
        await browser.close().catch((e: unknown) => { if (!job.signal?.aborted) throw e; });
      }
    },
  };
  return engine;
}

// External (@sparticuz/chromium / Puppeteer): createBrowserContext() disconnects --single-process headless shell on Linux, so reuse tabs in the default context.
export function sharedChromiumPrintEngine(): PrintEngine & { close(): Promise<void> } {
  let browserPromise: Promise<Browser> | null = null;
  let closed = false;

  const close = async () => {
    closed = true;
    const current = browserPromise;
    browserPromise = null;
    if (!current) return;
    const browser = await current.catch(() => null);
    if (browser) await stopBrowser(browser);
  };

  const getBrowser = async (timeoutMs: number, waitsMs: number[]): Promise<Browser> => {
    if (closed) closed = false;
    if (browserPromise) {
      const existing = await browserPromise.catch(() => null);
      if (existing && existing.connected) return existing;
      browserPromise = null;
    }
    const chromium = await findChromium();
    if (!chromium) throw new Error("print engine: no Chromium here; set CHROMIUM_PATH");
    const launched = startBrowser(() => puppeteer.launch({ ...chromium, headless: true, timeout: timeoutMs }), waitsMs);
    browserPromise = launched;
    try {
      const browser = await launched;
      browser.once("disconnected", () => { if (browserPromise === launched) browserPromise = null; });
      return browser;
    } catch (e) {
      if (browserPromise === launched) browserPromise = null;
      throw e;
    }
  };

  return {
    close,
    async print(job) {
      job.signal?.throwIfAborted();
      const { timeoutMs, waitsMs } = browserStartPlan();
      const browser = await stoppableStart(() => getBrowser(timeoutMs, waitsMs), job.signal);
      job.signal?.throwIfAborted();
      const page = await browser.newPage();
      const onAbort = () => { void page.close().catch(() => undefined); };
      job.signal?.addEventListener("abort", onAbort, { once: true });
      try {
        job.signal?.throwIfAborted();
        return await printWithPage(page, job, timeoutMs);
      } finally {
        job.signal?.removeEventListener("abort", onAbort);
        if (!page.isClosed()) {
          await page.close().catch(() => undefined);
        }
      }
    },
  };
}
