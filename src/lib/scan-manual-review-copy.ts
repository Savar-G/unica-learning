// Placeholder wording. Approve and replace these strings before enabling SCAN_MANUAL_REVIEW_ENABLED.
export const SCAN_MANUAL_REVIEW_COPY = {
  offer: "Page {page}: We couldn't line up the photo. You can send it to our team.",
  send: "Send it to our team",
  placed: "Our team placed your photo on page {page}.",
  received: "We received your photo of page {page}. Our team will check it.",
  delete: "Delete this photo",
  deleteFailed: "We couldn't delete this photo. Try again.",
  failed: "We couldn't send the photo to our team. Try again.",
} as const;

export type ScanReviewOffer = { photo_id: string; page_number: number; requested: boolean; placed: boolean };
