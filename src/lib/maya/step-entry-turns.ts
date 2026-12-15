// The session side of the child's step entry (UNI-392): which cell the screen offers now, and the check of one entry
// against it. The offer is off: no session plan sets `stepEntry` yet, so every lesson runs as before and every entry is
// "stale". Recording a result as graded evidence for Maya's next line comes with the plan that offers the cell.
import { gradeStepEntry, sameStepEntryTarget, type StepEntryResult, type StepEntryTarget } from "./step-entry";
import { isTeaching, type Session } from "./session";

/** The screen offers this cell once the board has drawn the batch it names, while Maya waits for the child. */
export function childStepEntryTarget(s: Session): StepEntryTarget | undefined {
  const offered = s.stepEntry?.offered;
  if (!offered || offered.boardRevision !== s.batches || s.outcome || s.safety.flagged || s.sensitiveHold || s.stopRequested ||
    s.solved !== null || s.noBoard || !isTeaching(s.state) || s.expect !== "child" || s.turn) return;
  return offered;
}

/** The verdict on one untrusted entry, or "stale" when the screen's target is not the cell offered now. Reads only. */
export function childStepEntryCheck(s: Session, target: StepEntryTarget, raw: unknown): StepEntryResult {
  const offered = childStepEntryTarget(s);
  if (!s.package || !offered || !sameStepEntryTarget(offered, target)) return "stale";
  return gradeStepEntry(s.package, offered.cell, raw) ?? "stale";
}
