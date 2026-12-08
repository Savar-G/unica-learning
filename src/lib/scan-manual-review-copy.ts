// Parent wording approved December 1.
export const SCAN_MANUAL_REVIEW_COPY = {
  offer: "Page {page}: We couldn't line up the photo. You can send it to our team.",
  send: "Send it to our team",
  placed: "Our team placed your photo on page {page}.",
  received: "We received your photo of page {page}. Our team will check it.",
  delete: "Delete this photo",
  deleteFailed: "We couldn't delete this photo. Try again.",
  failed: "We couldn't send the photo to our team. Try again.",
} as const;

// Proposed wording for an upload whose page could not be identified.
export const UNMATCHED_SCAN_REVIEW_COPY = {
  offer: "We couldn't identify the page. You can send the photo to our team.",
  received: "We received your photo. Our team will check it.",
  photo: "Uploaded photo",
} as const;

export type ScanReviewOffer = { photo_id: string; page_number: number | null; requested: boolean; placed: boolean };
