import type { PageModel } from "../contract";

const operators = new Set(["+", "−", "-", "×", "÷", "="]);
const isOperator = (text: string) => operators.has(text);

type Operator = { text: string; x: number };
type Row = { item: string; operators: Operator[] };

export function checkOperatorAlignment(page: PageModel, tolerance = 0.5) {
  const lanes = new Map(page.regions.filter(region => region.role === "slot").map(region => [region.item, region.rect.x]));
  const cohorts = new Map<string, Row[]>();
  for (const region of page.regions) {
    if (region.role !== "question" || !region.item) continue;
    const lane = lanes.get(region.item);
    if (lane === undefined) continue;
    const marks = region.ink.flatMap(mark => mark.kind === "text" && isOperator(mark.text)
      ? [{ text: mark.text, x: mark.rect.x }]
      : []);
    if (!marks.length) continue;

    // Compare the same drawing form in the same column, irrespective of its digit count.
    const form = region.ink.map(mark => mark.kind !== "text" ? mark.kind
      : isOperator(mark.text) ? mark.text
      : mark.align === "center" ? "centered-text" : "text");
    const key = JSON.stringify([lane, form]);
    const rows = cohorts.get(key) ?? [];
    rows.push({ item: region.item, operators: marks });
    cohorts.set(key, rows);
  }
  return [...cohorts.values()].flatMap(rows => rows[0].operators.flatMap(({ text }, i) => {
    const positions = rows.map(row => ({ item: row.item, x: row.operators[i].x }));
    const values = positions.map(position => position.x);
    const spread = Math.max(...values) - Math.min(...values);
    return spread > tolerance
      ? [{ page: page.page, template: page.template, operator: text, index: i, spread, positions }]
      : [];
  }));
}
