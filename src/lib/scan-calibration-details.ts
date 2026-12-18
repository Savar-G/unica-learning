import type { RetakeCause } from "@/lib/scan-retake-cause";
import { SCAN_MARKS, type Box, type Point, type ScanMark } from "@/lib/workbook-print-contract";

export type CalibrationRefusal = "marks-missing" | "marks-inconsistent" | "page-mismatch" | "ambiguous-page" | "orientation-unclear" | "qr-mismatch" | "corner-covered" | "retake";

export interface CoveredRegionDetails {
  question: number;
  region: number;
  shown: number;
  examined: number;
  required: number;
}

export interface PageFitDetails {
  score: number;
  examined: number;
  visible: number;
}

export interface ScanCalibrationDetails {
  markCandidates?: number;
  marks?: { found: number[]; hidden: number[]; missing: number[] };
  qrRead: 0 | 1 | 2;
  placement?: 1 | 2;
  qrCorners?: Point[];
  qrPatches?: number;
  qrSeed?: "print-patches" | "paper-edges";
  anchors?: { windows: number; found: number; worst: number | null };
  pageFit?: PageFitDetails & { placement: 1 | 2 };
  covered?: CoveredRegionDetails[];
  retakeCause?: RetakeCause;
}

export function noteScanMarks(details: ScanCalibrationDetails, hidden: readonly ScanMark[], missing: readonly ScanMark[]) {
  const indices = (marks: readonly ScanMark[]) => marks.map(mark => SCAN_MARKS.indexOf(mark));
  details.marks = {
    found: indices(SCAN_MARKS.filter(mark => !hidden.includes(mark) && !missing.includes(mark))),
    hidden: indices(hidden),
    missing: indices(missing),
  };
}

export function noteScanCode(details: ScanCalibrationDetails, corners: readonly Point[], matches: boolean) {
  if (!matches && details.qrRead === 2) return;
  details.qrRead = matches ? 2 : 1;
  details.qrCorners = corners.map(({ x, y }) => ({ x: Math.round(x), y: Math.round(y) }));
}

export type AnswerPlacement = { box: Box; offset: Point } & (
  { issue?: "alignment" } | { issue: "covered"; ring: Pick<CoveredRegionDetails, "shown" | "examined" | "required"> }
);
