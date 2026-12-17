import type { StartCheck } from "@/lib/admin-start-check";

/** UNI-383, staff only: said beside the button that makes a workbook. It never blocks the button. */
export function StartCheckNote({ check, className = "rec-warn" }: { check?: StartCheck; className?: string }) {
  if (!check) return null;
  return <p role="status" className={className}>{check === "unread"
    ? "The test could not be read, so we can't tell if the start is too low. Reload the page."
    : "The test ran out of questions before it found a topic this child couldn't do. They may know more than the start shows. Check the start before making a workbook."}</p>;
}
