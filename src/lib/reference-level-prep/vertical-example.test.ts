import { describe, expect, it } from "vitest";
import { renderColumnExample, renderDivisionExample, verticalExampleCss } from "./vertical-example";

describe("vertical worked examples", () => {
  it("uses matching one-digit cells for both operands, the answer and the carry", () => {
    const html = renderColumnExample({ a: 57, b: 28, sign: "+", answer: 85, topMarks: { 1: 1 } });
    const cell = (text: string) => `<span class="worked-cell">${text}</span>`;

    expect(verticalExampleCss).toContain("--digit-width: 1ch");
    expect(verticalExampleCss).toContain(".worked-cell { flex: 0 0 var(--digit-width);");
    expect(html).toContain(`class="worked-row worked-marks">${cell('<span class="worked-mark">1</span>')}${cell("")}</div>`);
    expect(html).toContain(`class="worked-row">${cell("5")}${cell("7")}</div>`);
    expect(html).toContain(`class="worked-operator">+</span>${cell("2")}${cell("8")}</div>`);
    expect(html).toContain(`class="worked-row worked-rule">${cell("8")}${cell("5")}</div>`);
  });

  it("keeps multi-digit borrow marks in one column and retains the crossed-out digits", () => {
    const html = renderColumnExample({ a: 834, b: 69, sign: "−", answer: 765, topMarks: { 0: 14, 1: 12, 2: 7 } });

    expect(html).toContain('<span class="worked-cell"><span class="worked-mark-wide">14</span></span>');
    expect(html).toContain('<span class="worked-cell"><del>4</del></span>');
  });

  it("uses the same cells for partial products and the long-division bracket", () => {
    const product = renderColumnExample({ a: 20, b: 22, sign: "×", answer: 440, partialProducts: [40, 400] });
    expect(product.match(/class="worked-row worked-rule"/g)).toHaveLength(2);
    expect(product).toContain('<div class="worked-row"><span class="worked-cell">4</span><span class="worked-cell">0</span><span class="worked-cell">0</span></div>');

    const division = renderDivisionExample({ a: 125, b: 4, answer: 31, remainder: 1 });
    expect(division).toContain('aria-label="125 ÷ 4 = 31 remainder 1"');
    expect(division).toContain('<div class="worked-row worked-quotient"><span class="worked-cell">3</span><span class="worked-cell">1</span></div>');
    expect(division).toContain('<div class="worked-row worked-dividend"><span class="worked-cell">1</span><span class="worked-cell">2</span><span class="worked-cell">5</span></div>');
  });
});
