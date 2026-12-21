import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ProgressPanels } from "@/components/parent-progress-panels";
import type { ProgressNumbers, SkillItemView } from "@/lib/parent-view";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: unknown; href: string }) => createElement("a", { href }, children as never) }));

const period = (key: "week" | "month" | "all") => ({ period: key, since: "2026-11-01", gain: 0, movedUp: 0, points: [] });
const skill = (code: string, masteredOn: string | null): SkillItemView => ({ code, name: `Skill ${code}`, masteredOn, sentence: masteredOn ? `Mastered ${masteredOn}.` : null });
const progress = (mastered: SkillItemView[], learning: SkillItemView[] = []): ProgressNumbers => ({
  summary: { mastered: mastered.length, needsHelp: 0, week: period("week"), month: period("month"), all: period("all") },
  weekDaysDone: 0, bookDaysDone: 0, workbookNumber: 1, startedOn: null, monthName: "November", topics: [],
  skills: { mastered, learning, needsHelp: [] },
});
const render = (p: ProgressNumbers) => renderToStaticMarkup(createElement(ProgressPanels, { name: "Leah", progress: p }));
const titles = (html: string) => [...html.matchAll(/<span class="pd-row-title">([^<]+)<\/span>/g)].map(m => m[1]);

it("keeps the three newest mastered skills in view and opens the full list of every mastered skill", () => {
  const html = render(progress([skill("a", "Nov 9"), skill("b", "Nov 8"), skill("c", "Nov 7"), skill("d", "Nov 6"), skill("e", null)], [skill("l", null)]));
  const [top, more] = html.split('<details class="pp-more">');
  expect(titles(top)).toEqual(["Skill l", "Skill a", "Skill b", "Skill c"]);
  expect(more).toContain("<summary><span>Show all 5 mastered skills</span>");
  expect(titles(more)).toEqual(["Skill d", "Skill e"]);
  expect(html.match(/<details/g)).toHaveLength(1);
  expect(html).not.toContain("<details class=\"pp-more\" open");
});

it("has no disclosure when every mastered skill already shows, and still lists skills mastered at the first test", () => {
  expect(render(progress([skill("a", "Nov 9"), skill("b", "Nov 8")]))).not.toContain("pp-more");
  const first = render(progress([skill("a", null)]));
  expect(first).toContain("Skills Leah is working on");
  expect(first).toContain("<summary><span>Show all 1 mastered skill</span>");
  expect(titles(first)).toEqual(["Skill a"]);
});
