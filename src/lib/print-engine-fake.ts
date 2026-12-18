import type { MeasuredElement, PrintEngine, PrintJob } from "@/lib/workbook-render";

const drawnLink = (sheet: string) => /data-measure="qr" data-qr-link="([^"]+)"><svg/.exec(sheet)?.[1] ?? null;

type Rect = Pick<MeasuredElement, "x" | "y" | "width" | "height">;
const DEFAULT: Rect = { x: 48, y: 48, width: 200, height: 100 };

function scanRect(name: string, page: { width: number; height: number }): Rect | undefined {
  const corner = /^scan-(t|b)(l|r)$/.exec(name);
  if (!corner) return undefined;
  return { x: corner[2] === "l" ? 22 : page.width - 40, y: corner[1] === "t" ? 22 : page.height - 40, width: 18, height: 18 };
}

export function fakePrintEngine(o: {
  rects?: Record<string, Rect>; overflow?: string[]; hidden?: string[]; blank?: string[]; qrText?: Record<number, string | null>; pdfPages?: number;
} = {}): PrintEngine & { jobs: PrintJob[] } {
  const jobs: PrintJob[] = [];
  return {
    jobs,
    async print(job) {
      jobs.push(job);
      const sheets = job.html.split(/<section data-sheet="\d+"/).slice(1);
      if (sheets.length !== job.sheets) throw new Error(`fake print engine: ${sheets.length} sheets for ${job.sheets}`);
      const measured = sheets.flatMap((html, sheet) => {
        const marks = [...html.matchAll(/data-measure="([^"]+)"[^>]*>([^<]*)/g)];
        return marks.map(([, name, text]): MeasuredElement => {
          const key = `${sheet + 1} ${name}`;
          const part = /^question-(\d+)-(content|answer)$/.exec(name) ?? /^region-(\d+)-()/.exec(name);
          const of = part ? o.rects?.[`${sheet + 1} question-${part[1]}`] ?? DEFAULT : undefined;
          const rect = o.rects?.[key]
            ?? (of && part![2] === "content" ? { ...of, height: of.height * 0.3 } : undefined)
            ?? (of ? { ...of, y: of.y + of.height * 0.3, height: of.height * 0.7 } : undefined)
            ?? (name === "sheet" ? { x: 0, y: 0, ...job.page } : scanRect(name, job.page) ?? DEFAULT);
          const over = o.overflow?.includes(key) ? 40 : 0;
          return {
            sheet, name, text: text.trim(), visible: !o.hidden?.includes(key), textPrinted: !o.blank?.includes(key), ...rect,
            clientWidth: rect.width, clientHeight: rect.height, scrollWidth: rect.width, scrollHeight: rect.height + over,
          };
        });
      });
      const width = Math.round(job.page.width * job.scale);
      const height = Math.round(job.page.height * job.scale);
      return {
        pdf: new TextEncoder().encode("%PDF-fake"),
        pdfPages: o.pdfPages ?? sheets.length,
        images: sheets.map((html, i) => ({
          png: new TextEncoder().encode(`png-${i + 1}`), width, height,
          qrText: o.qrText && i + 1 in o.qrText ? o.qrText[i + 1] : drawnLink(html),
        })),
        measured,
      };
    },
  };
}
