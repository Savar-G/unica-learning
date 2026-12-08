import { describe, expect, it } from "vitest";
import { renderColumnExample, renderDivisionExample, verticalExampleCss } from "./vertical-example";

const cell = (text: string) => `<span class="worked-cell">${text}</span>`;

describe("vertical worked examples", () => {
  it("right-aligns uneven operands with a carry left of both operands", () => {
    const html = renderColumnExample({ a: "97", b: 8, sign: "+", answer: 105, topMarks: { 2: 1, 1: 1 } });

    expect(verticalExampleCss).toContain("--digit-width: 1ch");
    expect(verticalExampleCss).toContain(".worked-row { display: flex; justify-content: flex-end; }");
    const carry = cell('<span class="worked-mark">1</span>');
    expect(html).toContain(`class="worked-row worked-marks">${carry}${carry}${cell("")}</div>`);
    expect(html).toContain(`class="worked-row">${cell("9")}${cell("7")}</div>`);
    expect(html).toContain(`class="worked-operator">+</span>${cell("8")}</div>`);
    expect(html).toContain(`class="worked-row worked-rule">${cell("1")}${cell("0")}${cell("5")}</div>`);
  });

  it("keeps multi-digit borrow marks in one column and retains the crossed-out digits", () => {
    const html = renderColumnExample({ a: 834, b: 69, sign: "−", answer: 765, topMarks: { 0: 14, 1: 12, 2: 7 } });

    const cellRule = verticalExampleCss.match(/\.worked-cell\s*\{([^}]+)\}/)?.[1];
    expect(cellRule).toContain("flex: 0 0 var(--digit-width);");
    expect(cellRule).toMatch(/(?:^|;)\s*width: var\(--digit-width\);/);
    expect(cellRule).toContain("min-width: 0;");
    expect(cellRule).toContain("max-width: var(--digit-width);");
    expect(cellRule).toContain("text-align: center;");
    expect(cellRule).toContain("white-space: nowrap;");
    expect(html).toContain(cell('<span class="worked-mark-wide">14</span>'));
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

  it.each([undefined, null, ""] as const)("omits the remainder for %j", (remainder) => {
    const html = renderDivisionExample({ a: 12, b: 4, answer: 3, remainder });

    expect(html).toContain('aria-label="12 ÷ 4 = 3"');
    expect(html).not.toContain('class="worked-remainder"');
  });

  it("renders a zero remainder", () => {
    const html = renderDivisionExample({ a: 12, b: 4, answer: 3, remainder: 0 });

    expect(html).toContain('aria-label="12 ÷ 4 = 3 remainder 0"');
    expect(html).toContain('<div class="worked-remainder">R 0</div>');
  });

  it.each([
    { a: 12.5 },
    { a: -5 },
    { a: "-5" as const },
    { b: 3.75 },
    { b: NaN },
    { answer: 16.25 },
    { answer: Infinity },
    { partialProducts: [1.5] },
  ])("rejects non-whole column values %o", (overrides) => {
    expect(() => renderColumnExample({ a: 12, b: 4, sign: "+", answer: 16, ...overrides }))
      .toThrow(/whole number/);
  });

  it.each([
    { a: 12.5 },
    { b: 2.5 },
    { answer: 2.4 },
    { remainder: 0.5 },
    { remainder: -1 },
  ])("rejects non-whole division values %j", (overrides) => {
    expect(() => renderDivisionExample({ a: 12, b: 5, answer: 2, ...overrides }))
      .toThrow(/whole number/);
  });

  it.each(["12.5", "", "<b>12</b>"])("rejects non-digit operand strings at runtime (%j)", (a) => {
    const input = { a, b: 4, sign: "+", answer: 16, topMarks: { 1: 1 } };
    expect(() => Reflect.apply(renderColumnExample, undefined, [input])).toThrow(/whole number/);
  });

  it.each([NaN, -1, 0.5, 2, Infinity, "01", ""])("rejects an invalid mark column %j", (place) => {
    expect(() => renderColumnExample({ a: 57, b: 28, sign: "+", answer: 85, topMarks: { [place]: 1 } }))
      .toThrow(/topMarks/);
  });

  it("escapes text in a mark", () => {
    const html = renderColumnExample({ a: 57, b: 28, sign: "+", answer: 85, topMarks: { 1: '<b>&"</b>' } });

    expect(html).toContain(cell('<span class="worked-mark-wide">&lt;b&gt;&amp;&quot;&lt;/b&gt;</span>'));
    expect(html).not.toContain("<b>");
  });
});
