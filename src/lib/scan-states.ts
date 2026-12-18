export const SCAN_PHOTO_STATES = ["reserved", "processing", "pending", "saved", "deleted", "expired", "rejected"] as const;
export type ScanPhotoState = (typeof SCAN_PHOTO_STATES)[number];

export const SCAN_JOB_STATES = ["queued", "running", "extracted", "finished"] as const;
export type ScanJobState = (typeof SCAN_JOB_STATES)[number];

export const SCAN_BLOCKED_REASONS = ["off", "budget", "price-unverified", "attempts", "pending", "unfinished"] as const;
export type ScanBlockedReason = (typeof SCAN_BLOCKED_REASONS)[number];

export const SCAN_CLEAN_FAILURES = ["rate-limit", "credit-limit"] as const;
export type ScanCleanFailure = (typeof SCAN_CLEAN_FAILURES)[number];

export const SCAN_REJECT_REASONS = ["qr", "size", "image", "flat", "page", "duplicate", "refused", "expired", "busy", "unavailable", "unexpected"] as const;
export type ScanRejectReason = (typeof SCAN_REJECT_REASONS)[number];

export const SCAN_CALIBRATION_STATES = ["running", "ready", "refused"] as const;
export type ScanCalibrationState = (typeof SCAN_CALIBRATION_STATES)[number];
