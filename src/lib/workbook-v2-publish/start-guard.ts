import { levelLabel } from "@/lib/workbook-v2-bank/level-names";

export interface GuardTest { id: string; start: { code: string; levelName: string; open: boolean } | null }
export type UsedStart = { from: "test"; code: string } | { from: "staff"; code: string };

export type StartStop = { reason: "newer-start" | "newer-clear" | "level-not-open"; problem: string };

export const TESTS_UNREAD = "This child's tests could not be read, so no workbook was made. Try again in a minute.";

export function startStop(newest: GuardTest | null, used: UsedStart | null): StartStop | null {
  if (!newest) return null;
  if (!newest.start) return { reason: "newer-clear", problem: "This child's newest test found no topic to start at. No workbook was made. Ask the product team what to do next." };
  const { code, levelName, open } = newest.start, label = levelLabel(levelName);
  if (!open) return { reason: "level-not-open", problem: `This child's newest test starts in ${label}, and ${label} workbooks aren't open yet. No workbook was made.` };
  if (!used || used.code === code) return null;
  const whose = used.from === "staff" ? "which staff set before that test" : "from an older test";
  return { reason: "newer-start", problem: `This child's newest test starts at topic ${code}, but this workbook would start at topic ${used.code}, ${whose}. No workbook was made. Ask the product team which start to use.` };
}
