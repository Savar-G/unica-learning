import type { ScanRefusal } from "@/lib/scan-crops";
import { PHOTO_PROBLEM_TEXT } from "@/lib/scan-photo-check-text";
import type { RetakeCause } from "@/lib/scan-retake-cause";

/** An existing scan stack instruction shared by the underexposed-photo diagnosis. */
export const WHOLE_PAGE_GOOD_LIGHT = "Take another photo of the whole page, flat and in good light.";
const CORNERS_IN_VIEW = "To check it, take another photo with all four corners in view.";
const LINE_UP = "We could not line up this page closely enough to check it.";

export const REFUSED: Record<ScanRefusal, string> = {
  "marks-missing": `We could not find the four corner marks on this page. ${CORNERS_IN_VIEW}`,
  "marks-inconsistent": "We could not line up the corner marks on this page. To check it, lay the page flat and take another photo.",
  "page-mismatch": "This photo does not match the printed page in its code. To check it, take another photo of the right page.",
  "orientation-unclear": "We could not tell which way up this page is. To check it, take another photo with the page upright.",
  "ambiguous-page": "We cannot tell which page this photo is of. To check it, fold the book back or take the page out, so only one page shows and fills the photo.",
  "corner-covered": "A corner of the page is covered, so we cannot be sure the answers there are this page's. To check it, move anything lying on the page and take another photo.",
  retake: `${LINE_UP} To check it, take the photo again, straight on, with the whole page flat and in view.`,
  "qr-mismatch": "We could not read the small code in the bottom-left corner. To check it, hold the phone steady and keep that corner in view, with no glare or shadow on the code.",
  "another-page": "Part of this photo looks like a different page. To check it, take another photo of this page on its own, flat, with nothing on top of it.",
  faint: "Part of the page is too bright, faint or covered to read. To check it, use even light without the flash and keep fingers and objects off the page.",
  "check-timeout": "We couldn't check this page right now. Try again in a minute.",
  "printed-page-changed": "We cannot line up this photo with the printed page.",
  failed: "We cannot line up this photo with the printed page.",
};

/** Reuse the existing refusal and photo-check instructions. Only the angle variation has draft copy. */
export function retakeGuidance(cause: RetakeCause | undefined, angleCopy: boolean): string | undefined {
  switch (cause) {
    case "shadow": return PHOTO_PROBLEM_TEXT.shadow;
    case "angle": return angleCopy ? `${LINE_UP} To check it, lay the page flat and hold your phone directly above it.` : REFUSED.retake;
    case "clipped": return CORNERS_IN_VIEW;
    case "dark": return WHOLE_PAGE_GOOD_LIGHT;
    case "blur": return PHOTO_PROBLEM_TEXT.blurry;
    default: return undefined;
  }
}
