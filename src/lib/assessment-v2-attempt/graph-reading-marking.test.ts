// The Level 9 graph-reading items (bank v2) are marked by the existing number and solution-pair readers, unchanged.
import { describe, expect, it } from "vitest";
import { checkedRow } from "@/lib/workbook-v2/bank/test-rows";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { GRAPH_READING_ITEMS } from "@/lib/workbook-v2/shapes/graph-reading";
import { boxesProblem, markAnswerV2 } from "./marking";

describe("marking the graph-reading items", () => {
  for (const item of GRAPH_READING_ITEMS) {
    it(`${item.topic} ${item.shape}: accepts the correct typed answer and refuses a wrong one`, () => {
      const checked = checkedRow({ id: "graph", form: item.form, shape: item.shape, limits: item.limits }, SHAPES);
      if (!checked.ok) throw new Error(checked.problem);
      for (const q of checked.questions) {
        expect(q.form).toBe(item.form);
        const expected = { levelId: "9", topicId: item.topic, form: q.form, boxes: q.boxes, lowestTerms: false };
        expect(boxesProblem(q.form, q.boxes)).toBeNull();
        expect(markAnswerV2(q.boxes, expected)).toMatchObject({ ok: true, right: true });
        // The same value typed another way is still right.
        expect(markAnswerV2(q.boxes.map(box => ` ${box}.0`), expected)).toMatchObject({ ok: true, right: true });
        const wrong = q.boxes.map((box, i) => (i === q.boxes.length - 1 ? String(Number(box) + 1) : box));
        expect(markAnswerV2(wrong, expected)).toMatchObject({ ok: true, right: false });
        if (q.boxes.length === 2 && q.boxes[0] !== q.boxes[1]) expect(markAnswerV2([...q.boxes].reverse(), expected)).toMatchObject({ ok: true, right: false });
      }
    });
  }
});
