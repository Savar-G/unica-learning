/** A photo defect is separate from the scanner's verdict. Older results have no diagnosis. */
export type RetakeCause = "shadow" | "angle" | "clipped" | "dark" | "blur" | "unknown";

export function readRetakeCause(value: unknown): RetakeCause | undefined {
  switch (value) {
    case "shadow": case "angle": case "clipped": case "dark": case "blur": case "unknown": return value;
    default: return undefined;
  }
}

const RETAKE_CAUSE_STATUS = {
  shadow: "shadow", angle: "steep_angle", clipped: "cut_off", dark: "dark", blur: "blurred", unknown: "other",
} as const satisfies Record<RetakeCause, string>;

/** Keep the existing analytics buckets for refusals without a specific diagnosis. */
export function retakeEventStatus(reason: string | null | undefined, rawCause: unknown) {
  const cause = readRetakeCause(rawCause);
  if (cause && cause !== "unknown") return RETAKE_CAUSE_STATUS[cause];
  if (reason === "marks-missing") return "cut_off";
  if (reason === "page-mismatch" || reason === "page") return "wrong_page";
  return reason === "qr-mismatch" ? "unreadable_code" : "other";
}
