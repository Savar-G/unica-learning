// Reading events for the placement report (UNI-376). They go to PostHog only while the visitor has accepted
// analytics (src/lib/track.ts drops them otherwise). A sample of readers, never a count.
// Events: report_section_seen, report_section_opened, report_scroll_depth, report_time_on_page,
// report_print_requested, report_retake_clicked. Props: section, depth, seconds, status, report_key. No personal data.

/** The report's sections, as `data-report-section` names, in page order. */
export const REPORT_SECTIONS = ["placement", "found", "reach", "next", "included", "full"] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

/** What a parent can open, as `data-report-open` names. The workbook viewer sets its own name on its opener. */
export const REPORT_OPENERS = ["question", "every-topic", "full-results", "workbook-viewer"] as const;
export type ReportOpener = (typeof REPORT_OPENERS)[number];

export const SCROLL_DEPTHS = [25, 50, 75, 100] as const;
/** Time on the page is sent when the page hides, and never adds up to more than this. */
export const TIME_CAP_SECONDS = 600;
/** High intent in the consented sample: a section opened, or scroll past this depth, or this many seconds. Config, not law. */
export const HIGH_INTENT = { depth: 75, seconds: 60 } as const;

/**
 * Whether a section counts as seen: a tenth of it, or two fifths of the screen, is in view. A section taller than ten
 * screens can only meet the second, so the browser's own ratio threshold would never report it.
 */
export function sectionQualifies(box: { top: number; bottom: number }, viewport: number): boolean {
  const height = box.bottom - box.top;
  const visible = Math.min(box.bottom, viewport) - Math.max(box.top, 0);
  if (height <= 0 || visible <= 0) return false;
  return visible / height >= 0.1 || visible >= viewport * 0.4;
}

export interface ReadingDeps {
  track: (event: string, props: Record<string, unknown>, options?: { beacon?: boolean }) => void;
  /** Milliseconds, any clock that only moves forward. */
  now: () => number;
  status: string;
  /** Whether analytics is accepted right now. Time is counted only while it is; unset means always. */
  allowed?: () => boolean;
  /** A random id per report, never the report id. Missing until the server hands one to the page. */
  reportKey?: string | null;
}

const isSection = (name: string): name is ReportSection => (REPORT_SECTIONS as readonly string[]).includes(name);
const isOpener = (name: string): name is ReportOpener => (REPORT_OPENERS as readonly string[]).includes(name);

/** The once-per-page-view rules of the reading events. The browser listeners that feed it live in use-report-reading.ts. */
export function createReadingState(deps: ReadingDeps) {
  const base = { status: deps.status, ...(deps.reportKey ? { report_key: deps.reportKey } : {}) };
  const seen = new Set<string>();
  const opened = new Set<string>();
  const depths = new Set<number>();
  const allowed = deps.allowed ?? (() => true);
  let visible = false;
  /** Start of the current stretch that is both on screen and allowed. Only such stretches count toward time on page. */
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
    /** A "see more", "show the question" or the workbook viewer was opened. Once per opener per page view. */
    opened(name: string) {
      if (isOpener(name) && once(opened, name)) deps.track("report_section_opened", { ...base, section: name });
    },
    /** Percent of the report that has been scrolled into view, 0 to 100. Each depth is sent once, in order. */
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
    /**
     * The visitor accepted or withdrew analytics. Time starts counting from an accept; time before it, and time that
     * was on screen when they withdrew, is never sent or charged to the cap.
     */
    consentChanged() {
      if (!visible) return;
      if (!allowed()) countedSince = null;
      else countedSince ??= deps.now();
    },
    /** The page hid (tab switch, close, leaving). Sends the counted seconds not sent yet, within the cap. */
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
