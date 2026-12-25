import type { ChildProcess } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import jsQR from "jsqr";
import sharp from "sharp";
import { afterAll, describe, expect, it, vi } from "vitest";
import { renderMonthlySummary } from "@/lib/monthly-summary";
import type { MonthlySummaryView } from "@/lib/parent-view";
import { browserStartPlan, chromiumPrintEngine, findChromium, sharedChromiumPrintEngine, startBrowser, stoppableStart } from "@/lib/print-engine-chromium";
import { renderWorkbook, type PrintEngine, type PrintJob, type WorkbookDraft } from "@/lib/workbook-render";
import { sampleDraft } from "@/lib/workbook-sample";
import { fixedTemplate } from "@/lib/workbook-template-fixed";
import { fixedTemplateFonts } from "@/lib/workbook-template-fonts";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const WORKBOOK = "55555555-5555-4555-8555-555555555555";
const TOKENS = ["Xq3vR8kLm2NpT7wYzA4bCd", "Ht6sJ9uEo1GiK5lMnB8vFr", "Wp2cQ7xZa4DyS0eR3tUgLk"];

describe("starting Chromium on a busy machine", () => {
  const noWait = async () => {};
  const { waitsMs } = browserStartPlan({});

  it("tries again when Chromium does not start, and uses the browser that started", async () => {
    let tries = 0;
    const waits: number[] = [];
    const browser = await startBrowser(async () => {
      tries++;
      if (tries === 1) throw new Error("Failed to launch the browser process:  Code: null");
      if (tries === 2) throw new Error("Timed out after 30000 ms while waiting for the WS endpoint URL to appear in stdout!");
      return "browser";
    }, waitsMs, async (ms) => { waits.push(ms); });
    expect(browser).toBe("browser");
    expect(tries).toBe(3);
    expect(waits).toEqual([5_000, 15_000]);
  });

  it("gives the last error after the last try", async () => {
    let tries = 0;
    await expect(startBrowser(async () => { tries++; throw new Error(`no start ${tries}`); }, waitsMs, noWait)).rejects.toThrow("no start 3");
    expect(tries).toBe(3);
  });

  it("starts once when the first try works", async () => {
    let tries = 0;
    await expect(startBrowser(async () => ++tries, waitsMs, noWait)).resolves.toBe(1);
  });

  it("gives a Vercel function one try inside its time limit, and the Mac 3 longer tries", async () => {
    const server = browserStartPlan({ VERCEL: "1" });
    expect(server).toEqual({ timeoutMs: 30_000, waitsMs: [0] });
    let tries = 0;
    await expect(startBrowser(async () => { tries++; throw new Error("no start"); }, server.waitsMs, noWait)).rejects.toThrow("no start");
    expect(tries).toBe(1);
    const mac = browserStartPlan({});
    expect(mac.timeoutMs).toBe(120_000);
    expect(mac.waitsMs).toHaveLength(3);
    expect(server.timeoutMs).toBeLessThan(150_000);
  });
});

const chromium = await findChromium();
const sharedEngine = sharedChromiumPrintEngine();
afterAll(() => sharedEngine.close());
const draft = () => sampleDraft({ workbookId: WORKBOOK, childId: CHILD, qrTokens: TOKENS });
const render = async (book: WorkbookDraft, change?: (page: number, html: string) => string) => {
  const template = fixedTemplate(await fixedTemplateFonts());
  const changed = change ? { ...template, page: (...a: Parameters<typeof template.page>) => change(a[0].number, template.page(...a)!) } : template;
  return renderWorkbook({ draft: book, parentId: PARENT, template: changed, engine: sharedEngine });
};

async function readQr(png: Uint8Array): Promise<string | null> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data ?? null;
}

describe.skipIf(!chromium)("renderWorkbook with Chromium", () => {
  it("prints the sample book: three PDF pages, a readable QR code on each page image, every box inside its image", async () => {
    const result = await render(draft());
    if (result.status !== "rendered") throw new Error(JSON.stringify(result));
    const [pdf, ...images] = result.files;

    expect(new TextDecoder("latin1").decode(pdf.bytes).match(/\/Type\s*\/Page\b/g)?.length).toBe(3);
    expect(await Promise.all(images.map((f) => readQr(f.bytes)))).toEqual(result.pages.map((p) => p.qrUrl));
    for (const [i, page] of result.workbook.pages.entries()) {
      expect(page.image).toMatchObject({ width: 1275, height: 1650 });
      expect(await sharp(images[i].bytes).metadata()).toMatchObject({ width: 1275, height: 1650 });
      for (const { box } of page.questions) {
        expect(box.x + box.width).toBeLessThanOrEqual(1275);
        expect(box.y + box.height).toBeLessThanOrEqual(1650);
        expect(box.width).toBeGreaterThan(400);
      }
    }

    if (process.env.RENDER_OUT) {
      await mkdir(process.env.RENDER_OUT, { recursive: true });
      for (const f of result.files) await writeFile(`${process.env.RENDER_OUT}/${f.path.split("/").pop()}`, f.bytes);
      await writeFile(`${process.env.RENDER_OUT}/boxes.json`, JSON.stringify(result.workbook.pages.map((p) => ({ page: p.number, boxes: p.questions.map((q) => q.box) })), null, 2));
    }
  }, 60_000);

  it("ends a print in progress when its signal aborts, and refuses a print after it", async () => {
    const engine = chromiumPrintEngine();
    const template = fixedTemplate(await fixedTemplateFonts());
    const whole = Date.now();
    await renderWorkbook({ draft: draft(), parentId: PARENT, template, engine });
    const wholeMs = Date.now() - whole;
    const stop = new AbortController();
    const started = Date.now();
    const stopping: PrintEngine = { print: (job) => engine.print({ ...job, signal: stop.signal }) };
    const printing = renderWorkbook({ draft: draft(), parentId: PARENT, template, engine: stopping });
    setTimeout(() => stop.abort(), 300);
    await expect(printing).rejects.toThrow();
    const stoppedMs = Date.now() - started;
    expect(stoppedMs).toBeLessThan(Math.max(wholeMs, 1000));
    await expect(engine.print({ html: "", sheets: 0, page: { width: 1, height: 1 }, scale: 1, signal: stop.signal })).rejects.toThrow();
  }, 60_000);

  it("fails a page with more questions than fit, naming what was pushed off it, and a question whose numbers do not fit its box", async () => {
    const book = draft();
    const [first, second] = book.pages[1].questions;
    book.pages[1].questions.push({ ...first, number: 5 }, { ...second, number: 6 });
    const third = book.pages[2].questions[2];
    third.package = { ...third.package, operation: { kind: "subtract", operands: [8000000615, 349] } };
    expect(await render(book)).toEqual({
      status: "failed",
      problems: [
        { page: 2, question: null, reason: "the content does not fit the page" },
        { page: 2, question: null, reason: "the page number is not printed" },
        { page: 2, question: null, reason: "the QR code is smaller than 0.6 inches or not inside the page" },
        { page: 2, question: 5, reason: "question 5 is not inside the page" },
        { page: 2, question: 6, reason: "question 6 is not inside the page" },
        { page: 3, question: 3, reason: "question 3 does not fit its space" },
      ],
    });
  }, 60_000);

  it("fails a hidden page number, a hidden question and a blank QR code", async () => {
    const hide = `style="visibility:hidden" `;
    const result = await render(draft(), (page, html) => {
      if (page === 1) return html.replace(`<span data-measure="page-number">`, `<span ${hide}data-measure="page-number">`);
      if (page === 2) return html.replace(`<div class="question" data-measure="question-2">`, `<div class="question" ${hide}data-measure="question-2">`);
      return html.replace("<svg ", `<svg ${hide}`);
    });
    expect(result).toEqual({
      status: "failed",
      problems: [
        { page: 1, question: null, reason: "the page number is not printed" },
        { page: 2, question: 2, reason: "question 2 is hidden" },
        { page: 3, question: null, reason: "the QR code does not read as the page's link" },
      ],
    });
  }, 60_000);

  it("fails a question whose text and numbers are hidden while its box shows, and a page number that leaves no ink", async () => {
    const style: Record<number, string> = {
      1: `[data-sheet="0"] [data-measure="page-number"]{color:transparent}`,
      2: `[data-sheet="1"] .sum>div:not(.rule){visibility:hidden}`,
      3: `[data-sheet="2"] .sum{color:#fff}`,
    };
    const result = await render(draft(), (page, html) => `<style>${style[page]}</style>${html}`);
    const notPrinted = (page: number) => [1, 2, 3, 4].map((q) => ({ page, question: q, reason: `question ${q}'s content is not printed` }));
    expect(result).toEqual({
      status: "failed",
      problems: [{ page: 1, question: null, reason: "the page number is not printed" }, ...notPrinted(2), ...notPrinted(3)],
    });
  }, 60_000);

  const unreadable: [string, string][] = [
    ["too small", `.sum{font-size:3px}`],
    ["shrunk", `.sum>div:not(.rule){transform:scale(.06)}`],
    ["partly clipped", `.sum>div:first-child{clip-path:inset(0 0 0 70%)}`],
    ["cut by an inner box", `.sum>div:not(.rule){height:26px;overflow:hidden}`],
    ["covered", `.sum{position:relative}.sum::after{content:"";position:absolute;inset:0;background:#eee}`],
    ["blurred", `.sum{filter:blur(5px)}`],
  ];
  it.each(unreadable)("fails question content that is %s", async (_name, css) => {
    const result = await render(draft(), (page, html) => (page === 2 ? `<style>[data-sheet="1"] ${css.replace(/}(?=.)/g, `}[data-sheet="1"] `)}</style>${html}` : html));
    expect(result).toEqual({
      status: "failed",
      problems: [1, 2, 3, 4].map((q) => ({ page: 2, question: q, reason: `question ${q}'s content is not printed` })),
    });
  }, 60_000);

  it("fails an operand covered by another line of the same question, which brings its own ink to the same place", async () => {
    const css = `[data-sheet="1"] .sum>div:nth-child(2){position:relative;top:-60px;background:#fff}`;
    const result = await render(draft(), (page, html) => (page === 2 ? `<style>${css}</style>${html}` : html));
    expect(result).toEqual({
      status: "failed",
      problems: [1, 2, 3, 4].map((q) => ({ page: 2, question: q, reason: `question ${q}'s content is not printed` })),
    });
  }, 60_000);

  it("checks each piece of text alone on a sheet with a text shadow: it prints, and a covered operand still fails", async () => {
    const shadow = `[data-sheet="1"] h1{text-shadow:0 0 40px #000}`;
    const cover = `[data-sheet="1"] .sum>div:nth-child(2){position:relative;top:-60px;background:#fff}`;
    const withShadow = (css: string) => render(draft(), (page, html) => (page === 2 ? `<style>${css}</style>${html}` : html));
    expect((await withShadow(shadow)).status).toBe("rendered");
    expect(await withShadow(shadow + cover)).toEqual({
      status: "failed",
      problems: [1, 2, 3, 4].map((q) => ({ page: 2, question: q, reason: `question ${q}'s content is not printed` })),
    });
  }, 60_000);

  it("prints content set tighter than its font's line box, and a word problem at line-height 1.2", async () => {
    const book = draft();
    const q = book.pages[2].questions[0];
    q.package = { ...q.package, text: "Mia has 12 bags of 3 apples. How many apples does she have?", operation: { kind: "multiply", operands: [12, 3] } };
    const result = await render(book, (_page, html) => `<style>.sum{line-height:54px}.text{line-height:1.2}</style>${html}`);
    expect(result.status).toBe("rendered");
  }, 60_000);

  it("fails a question with no answer space", async () => {
    const result = await render(draft(), (page, html) => (page === 2 ? `<style>[data-sheet="1"] .rule{display:none}</style>${html}` : html));
    expect(result).toEqual({
      status: "failed",
      problems: [1, 2, 3, 4].map((q) => ({ page: 2, question: q, reason: `question ${q} has no answer space` })),
    });
  }, 60_000);
});

describe.skipIf(!chromium)("trial prints with Chromium", () => {
  const jobs = async (change: (html: string) => string = (html) => html): Promise<PrintJob[]> => {
    const template = fixedTemplate(await fixedTemplateFonts());
    const out: PrintJob[] = [];
    for (const page of draft().pages) {
      await renderWorkbook({ draft: { ...draft(), pages: [page] }, parentId: PARENT, template, engine: { print: (job) => { out.push({ ...job, html: change(job.html) }); return sharedEngine.print(job); } } });
    }
    return out;
  };
  const watched = () => {
    const browsers: ChildProcess[] = [];
    const trials = chromiumPrintEngine({ trials: { onBrowser: (process) => browsers.push(process!) } }).trials!();
    const stillOpen = () => browsers.filter((b) => b.exitCode === null && b.signalCode === null).length;
    return { browsers, trials, stillOpen };
  };
  const seen = (out: Awaited<ReturnType<PrintEngine["print"]>>) => ({ measured: out.measured, pdfPages: out.pdfPages, images: out.images.map(({ width, height, qrText }) => ({ width, height, qrText })) });

  it("measures each page as today's print does, in one browser, and reuses the result of a page it has seen", async () => {
    const pages = await jobs();
    const wanted = await Promise.all(pages.map(async (job) => seen(await sharedEngine.print(job))));
    const { browsers, trials, stillOpen } = watched();
    try {
      const outs = await Promise.all([...pages, ...pages].map((job) => trials.print(job)));
      expect(outs.map(seen)).toEqual([...wanted, ...wanted]);
      expect(pages.map((_, i) => outs[i] === outs[i + pages.length])).toEqual(pages.map(() => true));
      expect((await Promise.all(pages.map((job) => trials.printInked(job)))).map(seen)).toEqual(wanted);
      expect(browsers).toHaveLength(1);
      await trials.close();
      expect(stillOpen()).toBe(0);
    } finally { await trials.close(); }
  }, 60_000);

  it.each([
    ["white text", ".sum{color:#fff}"],
    ["covered text", `.sum{position:relative}.sum::after{content:"";position:absolute;inset:0;background:#eee}`],
    ["an operand covered by another line, which brings its own ink", ".sum>div:nth-child(2){position:relative;top:-60px;background:#fff}"],
  ])("does not see %s in a trial, and sees it in the ink check of a kept page", async (_name, css) => {
    const [, job] = await jobs((html) => html.replace("<body>", `<body><style>${css}</style>`));
    const printed = (out: Awaited<ReturnType<PrintEngine["print"]>>) => out.measured.find((m) => m.name === "question-1-content")!.textPrinted;
    const trials = chromiumPrintEngine().trials!();
    try {
      expect(printed(await sharedEngine.print(job))).toBe(false);
      expect(printed(await trials.print(job))).toBe(true);
      expect(printed(await trials.printInked(job))).toBe(false);
    } finally { await trials.close(); }
  }, 60_000);

  it("starts one more browser when its browser dies, then goes back to today's print", async () => {
    const pages = await jobs();
    const wanted = await Promise.all(pages.map(async (job) => seen(await sharedEngine.print(job))));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { browsers, trials, stillOpen } = watched();
    try {
      expect(seen(await trials.print(pages[0]))).toEqual(wanted[0]);
      browsers.at(-1)!.kill("SIGKILL");
      expect(seen(await trials.print(pages[1]))).toEqual(wanted[1]);
      expect(browsers).toHaveLength(2);
      browsers.at(-1)!.kill("SIGKILL");
      const full = await trials.print(pages[2]);
      expect(seen(full)).toEqual(wanted[2]);
      expect(full.pdf.length).toBeGreaterThan(0);
      expect(browsers).toHaveLength(2);
      await trials.close();
      expect(stillOpen()).toBe(0);
    } finally { await trials.close(); warn.mockRestore(); }
  }, 60_000);

  it("closes its browser when the job stops, and starts none after it", async () => {
    const [job] = await jobs();
    const hung = createServer(() => undefined);
    await new Promise<void>((done) => hung.listen(0, "127.0.0.1", done));
    const stop = new AbortController();
    const { browsers, trials, stillOpen } = watched();
    try {
      await trials.print({ ...job, signal: stop.signal });
      const waiting = trials.print({ ...job, html: job.html.replace("<body>", `<body><img src="http://127.0.0.1:${(hung.address() as AddressInfo).port}/">`), signal: stop.signal });
      setTimeout(() => stop.abort(new Error("stopped")), 200);
      await expect(waiting).rejects.toThrow();
      await expect(trials.print({ ...job, html: `${job.html} `, signal: stop.signal })).rejects.toThrow("stopped");
      expect(browsers).toHaveLength(1);
      expect(stillOpen()).toBe(0);
    } finally { await trials.close(); hung.closeAllConnections(); hung.close(); }
  }, 60_000);

  it.each([
    ["picture", (at: string) => `<img style="position:absolute" src="${at}">`],
    ["font", (at: string) => `<style>@font-face{font-family:Slow;src:url(${at})}</style><p style="position:absolute;font-family:Slow">a</p>`],
  ])("gives a page whose %s never loads two short tries, then leaves it to today's print", async (_name, html) => {
    const [job] = await jobs();
    let asked = 0;
    const slow = createServer((_req, res) => { if (++asked > 2) res.end("x"); });
    await new Promise<void>((done) => slow.listen(0, "127.0.0.1", done));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const trials = chromiumPrintEngine({ trials: { timeoutMs: 5_000 } }).trials!();
    try {
      const out = await trials.print({ ...job, html: job.html.replace("<body>", `<body>${html(`http://127.0.0.1:${(slow.address() as AddressInfo).port}/`)}`) });
      expect(out.pdf.length).toBeGreaterThan(0);
      expect(asked).toBe(3);
      expect(warn).toHaveBeenCalledTimes(2);
    } finally { await trials.close(); slow.closeAllConnections(); slow.close(); warn.mockRestore(); }
  }, 60_000);
});

describe.skipIf(!chromium)("the monthly summary with Chromium", () => {
  const view: MonthlySummaryView = {
    firstName: "Leah", schoolGrade: 3, month: "2026-10", madeOn: "2026-11-05",
    level: { working: 4, earlySign: false, testedOn: "2026-09-10", unreliable: false },
    areas: [
      { area: "number", name: "Number and operations", level: 4, label: "ahead", earlySign: false },
      { area: "fractions", name: "Fractions and decimals", level: 2, label: "building-up", earlySign: true },
      { area: "algebra", name: "Patterns and algebra", level: 3, label: "at-grade", earlySign: false },
      { area: "shapes", name: "Shapes, measurement and data", level: 3, label: "at-grade", earlySign: true },
    ],
    mailed: [{ number: 2, shippedOn: "2026-10-14" }, { number: 3, shippedOn: "2026-10-28" }],
    daysScanned: 9, mayaCalls: 4,
    next: { earliest: "2026-11-11", latest: "2026-11-25" },
  };

  it("prints the summary on one Letter page", async () => {
    const out = await renderMonthlySummary({ view, engine: sharedEngine, fonts: await fixedTemplateFonts() });
    if (out.status !== "rendered") throw new Error(JSON.stringify(out));
    expect(new TextDecoder("latin1").decode(out.pdf).match(/\/Type\s*\/Page\b/g)?.length).toBe(1);
    expect(await sharp(out.png).metadata()).toMatchObject({ width: 1275, height: 1650 });
    if (process.env.RENDER_OUT) {
      await mkdir(process.env.RENDER_OUT, { recursive: true });
      await writeFile(`${process.env.RENDER_OUT}/monthly-summary.pdf`, out.pdf);
      await writeFile(`${process.env.RENDER_OUT}/monthly-summary.png`, out.png);
    }
  }, 60_000);

  const most = (firstName: string): MonthlySummaryView => ({
    ...view,
    firstName,
    schoolGrade: 9,
    level: { working: 0, earlySign: true, testedOn: "2026-09-10", unreliable: false },
    areas: view.areas.map((a) => ({ ...a, level: 0, label: "building-up", earlySign: true })),
    mailed: [1, 2, 3, 4].map((number) => ({ number, shippedOn: `2026-10-${String(number * 7).padStart(2, "0")}` })),
    daysScanned: 30, mayaCalls: 31,
  });
  it.each([
    ["words", "Maximiliana Alexandrina Josephine Wilhelmina Bartholomew Ann"],
    ["one word", "W".repeat(60)],
  ])("fits the fullest summary on one page with a 60-character name in %s", async (_, firstName) => {
    expect(firstName).toHaveLength(60);
    const out = await renderMonthlySummary({ view: most(firstName), engine: sharedEngine, fonts: await fixedTemplateFonts() });
    expect(out.status).toBe("rendered");
  }, 60_000);

  it("prints a crafted name as text: it runs no script and loads nothing", async () => {
    const asked: string[] = [];
    const server = createServer((req, res) => { asked.push(req.url ?? ""); res.end("x"); });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const firstName = `<img src="${at}/img"><script>fetch("${at}/script")</script>`;
      const out = await renderMonthlySummary({ view: { ...view, firstName }, engine: sharedEngine, fonts: await fixedTemplateFonts() });
      expect(out.status).toBe("rendered");
      expect(asked).toEqual([]);
    } finally {
      server.close();
    }
  }, 60_000);

  it("fails a summary too long for one page", async () => {
    const long = { ...view, mailed: Array.from({ length: 40 }, (_, i) => ({ number: i + 1, shippedOn: "2026-10-14" })) };
    expect(await renderMonthlySummary({ view: long, engine: sharedEngine, fonts: await fixedTemplateFonts() })).toEqual({ status: "failed", reason: "the summary does not fit on one page" });
  }, 60_000);
});

describe("a stop while Chromium starts", () => {
  it("does not wait for a slow start, and closes the browser that starts after it", async () => {
    let started: (b: { close(): Promise<void> }) => void = () => undefined;
    let closed = 0;
    const stop = new AbortController();
    const starting = stoppableStart(() => new Promise<{ close(): Promise<void> }>((resolve) => { started = resolve; }), stop.signal);
    stop.abort(new Error("stopped"));
    await expect(starting).rejects.toThrow("stopped");
    started({ close: async () => { closed++; } });
    await new Promise((r) => setTimeout(r, 0));
    expect(closed).toBe(1);
  });

  it("does not try to start again after a stop", async () => {
    const stop = new AbortController();
    let tries = 0;
    const noWait = async () => undefined;
    await expect(startBrowser(async () => { tries++; stop.abort(new Error("stopped")); throw new Error("no start"); }, [0, 5, 15], noWait, stop.signal)).rejects.toThrow("no start");
    expect(tries).toBe(1);
  });

  it("starts as before with no signal", async () => {
    const browser = { close: async () => undefined };
    await expect(stoppableStart(async () => browser)).resolves.toBe(browser);
  });

  it("skips Chromium discovery only in non-production Vitest when SKIP_CHROMIUM_TESTS=1", async () => {
    const prevSkip = process.env.SKIP_CHROMIUM_TESTS;
    const prevPath = process.env.CHROMIUM_PATH;
    const prevVitest = process.env.VITEST;
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      process.env.SKIP_CHROMIUM_TESTS = "1";
      process.env.CHROMIUM_PATH = "/nonexistent/chrome";
      process.env.VITEST = "true";
      (process.env as Record<string, string | undefined>).NODE_ENV = "test";
      await expect(findChromium()).resolves.toBeNull();

      process.env.VITEST = "false";
      await expect(findChromium()).resolves.toEqual({ executablePath: "/nonexistent/chrome", args: [] });

      process.env.VITEST = "true";
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      await expect(findChromium()).resolves.toEqual({ executablePath: "/nonexistent/chrome", args: [] });
    } finally {
      if (prevSkip === undefined) delete process.env.SKIP_CHROMIUM_TESTS;
      else process.env.SKIP_CHROMIUM_TESTS = prevSkip;
      if (prevPath === undefined) delete process.env.CHROMIUM_PATH;
      else process.env.CHROMIUM_PATH = prevPath;
      if (prevVitest === undefined) delete process.env.VITEST;
      else process.env.VITEST = prevVitest;
      if (prevNodeEnv === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV;
      else (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    }
  });
});
