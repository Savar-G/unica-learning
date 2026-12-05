// Shared by the standalone workbook review pages. Keep the font on the grid so
// 1ch is measured at digit size, including in rows with smaller carry marks.
export const verticalExampleCss = `
.worked-vertical {
  --digit-width: 1ch;
  display: inline-grid;
  font-family: ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
  margin: .5rem 0 1rem;
}
.worked-row { display: flex; justify-content: flex-end; }
.worked-cell { flex: 0 0 var(--digit-width); text-align: center; }
.worked-stack > .worked-row { position: relative; padding-inline-start: 1.35ch; }
.worked-operator { position: absolute; inset-inline-start: 0; }
.worked-marks { color: var(--worked-mark-color, currentColor); }
.worked-mark { font-size: .75em; }
.worked-mark-wide { font-size: .5em; }
.worked-rule { border-top: 1px solid; padding-top: .15em; }
.worked-bracket {
  grid-template-columns: max-content max-content max-content;
  column-gap: .25ch;
  align-items: baseline;
}
.worked-quotient { grid-column: 2; }
.worked-remainder { grid-column: 3; margin-inline-start: .25ch; }
.worked-divisor { grid-area: 2 / 1; }
.worked-dividend { grid-area: 2 / 2; border-top: 1px solid; border-left: 1px solid; }
`;

type Digits = number | string;
type ColumnExample = {
  a: Digits;
  b: Digits;
  sign: "+" | "−" | "×";
  answer: Digits;
  /** Places are counted from the ones column, starting at zero. */
  topMarks?: Readonly<Record<number, Digits>>;
  partialProducts?: readonly Digits[];
};

type DivisionExample = {
  a: Digits;
  b: Digits;
  answer: Digits;
  remainder?: Digits | null;
};

function escapeHtml(value: Digits): string {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function cell(content: string): string {
  return `<span class="worked-cell">${content}</span>`;
}

function digits(value: Digits): string {
  return Array.from(String(value), (digit) => cell(escapeHtml(digit))).join("");
}

export function renderColumnExample({
  a, b, sign, answer, topMarks = {}, partialProducts = [],
}: ColumnExample): string {
  const top = Array.from(String(a));
  const marks = Object.entries(topMarks);
  // A carry can introduce a place to the left of the top operand.
  const markColumns = Math.max(top.length, ...marks.map(([place]) => Number(place) + 1));
  const markRow = marks.length === 0 ? "" : Array.from({ length: markColumns }, (_, index) => {
    const mark = topMarks[markColumns - index - 1];
    if (mark === undefined) return cell("");
    const size = String(mark).length === 1 ? "worked-mark" : "worked-mark-wide";
    return cell(`<span class="${size}">${escapeHtml(mark)}</span>`);
  }).join("");

  const topRow = top.map((digit, index) => {
    const content = escapeHtml(digit);
    const borrowed = sign === "−" && topMarks[top.length - index - 1] !== undefined;
    return cell(borrowed ? `<del>${content}</del>` : content);
  }).join("");

  const partialRows = partialProducts.map((product, index) =>
    `<div class="worked-row${index === 0 ? " worked-rule" : ""}">${digits(product)}</div>`,
  ).join("");
  const label = escapeHtml(`${a} ${sign} ${b} = ${answer}`);
  return `<div class="worked-vertical worked-stack" role="img" aria-label="${label}">
${markRow ? `<div class="worked-row worked-marks">${markRow}</div>` : ""}
<div class="worked-row">${topRow}</div>
<div class="worked-row"><span class="worked-operator">${escapeHtml(sign)}</span>${digits(b)}</div>
${partialRows}
<div class="worked-row worked-rule">${digits(answer)}</div>
</div>`;
}

export function renderDivisionExample({ a, b, answer, remainder }: DivisionExample): string {
  const hasRemainder = remainder != null;
  const rest = hasRemainder ? `<div class="worked-remainder">R ${escapeHtml(remainder)}</div>` : "";
  const label = escapeHtml(`${a} ÷ ${b} = ${answer}${hasRemainder ? ` remainder ${remainder}` : ""}`);
  return `<div class="worked-vertical worked-bracket" role="img" aria-label="${label}">
<div class="worked-row worked-quotient">${digits(answer)}</div>
${rest}
<div class="worked-row worked-divisor">${digits(b)}</div>
<div class="worked-row worked-dividend">${digits(a)}</div>
</div>`;
}
