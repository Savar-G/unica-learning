export const SCAN_MANUAL_REVIEW_COPY = {
  offer: "Page {page}: We couldn't line up the photo. You can send it to our team.",
  orSend: "Can't get a better photo?",
  send: "Send it to our team",
  placed: "Our team placed your photo on page {page}.",
  received: "We received your photo of page {page}. Our team will check it.",
  delete: "Delete this photo",
  deleteFailed: "We couldn't delete this photo. Try again, or email",
  failed: "We couldn't send the photo to our team. Try again, or email",
} as const;

export const UNMATCHED_SCAN_REVIEW_COPY = {
  offer: "We couldn't identify the page. You can send the photo to our team.",
  received: "We received your photo. Our team will check it.",
  photo: "Uploaded photo",
} as const;

export interface HelpPage { book: number; pageNumber: number; childId: string }

export const SCAN_TEAM_HELP_COPY = {
  ask: "Ask our team for help",
  what: "This sends our team a message, not your photo.",
  failed: "We couldn't send your message. Try again, or email",
  received: (page: HelpPage | null) => `We received your message about ${page ? `page ${page.pageNumber}` : "the photo we couldn't identify"}. Our team will look into it. The message does not send your photo for marking. You can try another photo at any time.`,
  message: (page: HelpPage | null) => page
    ? `Page scanning help: Workbook ${page.book}, page ${page.pageNumber}. A photo of this page did not work. No photo was sent with this message.`
    : "Page scanning help: a photo did not work, and we could not identify the page or the child. No photo was sent with this message.",
} as const;

export type ScanReviewOffer = { photo_id: string; page_number: number | null; requested: boolean; placed: boolean; retake_of: string | null };
