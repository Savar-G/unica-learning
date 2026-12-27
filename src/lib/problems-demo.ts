import type { HealthRow } from "@/lib/admin-health";
import type { Problem } from "@/lib/problems";

export const DEMO_WAITING: HealthRow[] = [
  { key: "marking_waiting", n7: 3, n30: 3 },
  { key: "feedback_new", n7: 1, n30: 1 },
  { key: "email_failed", n7: 1, n30: 2 },
];

export function demoProblems(now: Date): Problem[] {
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
  const base = { source: "app", mine: false, owner: null, reporter: null, seen: 1, fixedAt: null, cameBack: false, affects: null, cause: null, fix: null, fixUrl: null } as const;
  return [
    { ...base, id: "00000000-0000-4000-8000-000000000001", area: "photos", title: "Photo checks are failing", status: "new", seen: 14, firstSeen: ago(3), lastSeen: ago(0.4),
      what: "The automatic check could not finish on a parent’s photo, so that photo is not marked yet.", affects: "2 families",
      cause: "The check runs out of time on large photos.", fix: "Give it more time and shrink the photo first.", fixUrl: "https://github.com/Savar-G/unica-learning/pull/1" },
    { ...base, id: "00000000-0000-4000-8000-000000000002", source: "crash", area: "tests", title: "The site crashes on /account/report/[id]", status: "new", cameBack: true, firstSeen: ago(200), lastSeen: ago(5), seen: 3,
      what: "Somebody opened this part of the site and it crashed instead of loading." },
    { ...base, id: "00000000-0000-4000-8000-000000000003", area: "photos", title: "Marking is failing on sent photos", status: "fixing", mine: true, owner: "Savar", seen: 6, firstSeen: ago(80), lastSeen: ago(26),
      what: "Marking stopped before it finished on a parent’s photo.", cause: "Two marking jobs started at the same time." },
    { ...base, id: "00000000-0000-4000-8000-000000000004", source: "team", area: "workbooks", title: "Print button does nothing on iPhone", status: "fixing", owner: "Cedric", reporter: "Cedric", firstSeen: ago(30), lastSeen: ago(30),
      what: "Tapping Print on a phone does not open the print window." },
    { ...base, id: "00000000-0000-4000-8000-000000000005", area: "feedback", title: "Parent feedback is not saving", status: "fixed", owner: "Savar", seen: 2, firstSeen: ago(150), lastSeen: ago(120), fixedAt: ago(96),
      what: "A parent sent feedback, but it did not save." },
  ];
}
