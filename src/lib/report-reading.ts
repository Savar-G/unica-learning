export const REPORT_SECTIONS = ["placement", "found", "reach", "next", "included", "full"] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

export const REPORT_OPENERS = ["question", "every-topic", "full-results", "workbook-viewer"] as const;
export type ReportOpener = (typeof REPORT_OPENERS)[number];

export const SCROLL_DEPTHS = [25, 50, 75, 100] as const;
export const TIME_CAP_SECONDS = 600;
export const HIGH_INTENT = { depth: 75, seconds: 60 } as const;

// External (IntersectionObserver): ratio thresholds (e.g., 0.1) never fire for elements taller than 10x viewport height, so also qualify by viewport fraction.
export function sectionQualifies(box: { top: number; bottom: number }, viewport: number): boolean {
  const height = box.bottom - box.top;
  const visible = Math.min(box.bottom, viewport) - Math.max(box.top, 0);
  if (height <= 0 || visible <= 0) return false;
  return visible / height >= 0.1 || visible >= viewport * 0.4;
}

export interface ReadingDeps {
  track: (event: string, props: Record<string, unknown>, options?: { beacon?: boolean }) => void;
  now: () => number;
  status: string;
  allowed?: () => boolean;
  reportKey?: string | null;
}

const isSection = (name: string): name is ReportSection => (REPORT_SECTIONS as readonly string[]).includes(name);
const isOpener = (name: string): name is ReportOpener => (REPORT_OPENERS as readonly string[]).includes(name);

export function createReadingState(deps: ReadingDeps) {
  const base = { status: deps.status, ...(deps.reportKey ? { report_key: deps.reportKey } : {}) };
  const seen = new Set<string>();
  const opened = new Set<string>();
  const depths = new Set<number>();
  const allowed = deps.allowed ?? (() => true);
  let visible = false;
  let countedSince: number | null = null;
  let sentSeconds = 0;

  function once(set: Set<string>, name: string) {
    if (set.has(name)) return false;
    set.add(name);
    return true;
  }

  return {
    sectionSeen(name: string) {
      if (isSection(name) && once(seen, name)) deps.track("report_section_seen", { ...base, section: name });
    },
    opened(name: string) {
      if (isOpener(name) && once(opened, name)) deps.track("report_section_opened", { ...base, section: name });
    },
    scrolled(percent: number) {
      for (const depth of SCROLL_DEPTHS) {
        if (percent >= depth && !depths.has(depth)) {
          depths.add(depth);
          deps.track("report_scroll_depth", { ...base, depth });
        }
      }
    },
    show() {
      if (visible) return;
      visible = true;
      countedSince = allowed() ? deps.now() : null;
    },
    consentChanged() {
      if (!visible) return;
      if (!allowed()) countedSince = null;
      else countedSince ??= deps.now();
    },
    hide() {
      const since = countedSince;
      visible = false;
      countedSince = null;
      if (since === null) return;
      const seconds = Math.min(Math.round((deps.now() - since) / 1000), TIME_CAP_SECONDS - sentSeconds);
      if (seconds < 1) return;
      sentSeconds += seconds;
      deps.track("report_time_on_page", { ...base, seconds }, { beacon: true });
    },
    printed() {
      deps.track("report_print_requested", base);
    },
    retakeClicked() {
      deps.track("report_retake_clicked", base);
    },
  };
}
