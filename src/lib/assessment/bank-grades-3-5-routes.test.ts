import { describe, expect, it } from "vitest";
import { bandFor, createSession, type Grade, type Province, type Question } from "@/lib/assessment";

const GRADES: Grade[] = [3, 4, 5];
const PROVINCES: Province[] = ["BC", "AB", "SK", "MB", "ON", "other"];
const ROUTES = ["up", "stay", "down"] as const;

describe("a grade 3-5 test, every route, every province", () => {
  const band = bandFor(3);

  it.each(GRADES.flatMap((grade) => PROVINCES.map((province) => ({ grade, province }))))(
    "grade $grade $province: enough drawings, exactly 7 suitable required drawings, and no repeated question",
    ({ grade, province }) => {
      expect(band.whiteboardRequired).toBe(7);
      for (let i = 0; i < 300; i++) {
        const s = createSession({ grade, province }, i * 7919 + 11);
        const drawing = (qs: Question[]) => qs.filter((q) => q.whiteboard).length;
        const poorestForm = Math.min(...ROUTES.map((r) => drawing(s.stage2[r])));
        expect(drawing(s.stage1) + poorestForm, `${province} seed ${s.seed}`).toBeGreaterThanOrEqual(band.whiteboardRequired);
        for (const route of ROUTES) {
          if (i < 150) {
            const required = [...s.stage1, ...s.stage2[route]].filter((q) => q.showWork);
            expect(required, `${province} seed ${s.seed} ${route}`).toHaveLength(band.whiteboardRequired);
            expect(required.every((q) => q.whiteboard), `${province} seed ${s.seed} ${route}`).toBe(true);
          }
          if (i < 20) {
            const asked = [...s.stage1, ...s.stage2[route]].map((q) => `${q.prompt} ${[...(q.choices ?? [])].sort()} ${JSON.stringify(q.figure ?? null)}`);
            expect(new Set(asked).size, `grade ${grade} ${province} seed ${s.seed} ${route}`).toBe(asked.length);
          }
        }
      }
    },
  );

});
