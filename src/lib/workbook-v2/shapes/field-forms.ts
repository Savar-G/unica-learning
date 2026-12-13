import type { FieldsFace } from "../contract";
import type { Item } from "./shape";

/** One real question for each independent width of a labelled worksheet row. */
export function fieldForms<Question>(
  items: readonly Item<Question>[], face: (question: Question) => FieldsFace,
): Item<Question>[] {
  const candidates = items.map(item => {
    const { prompt, rows } = face(item.question);
    return { item, parts: rows.length, prompt: prompt.length, label: Math.max(...rows.map(row => row.label.length)),
      answer: Math.max(...item.answer.parts.map(part => part.value.length)) };
  });
  const widest = new Set<Item<Question>>();
  for (const parts of new Set(candidates.map(candidate => candidate.parts))) {
    const form = candidates.filter(candidate => candidate.parts === parts);
    for (const axis of ["prompt", "label", "answer"] as const) {
      widest.add(form.reduce((max, one) => one[axis] > max[axis] ? one : max).item);
    }
  }
  return [...widest];
}
