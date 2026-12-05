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
.worked-cell {
  flex: 0 0 var(--digit-width);
  width: var(--digit-width);
  min-width: 0;
  max-width: var(--digit-width);
  text-align: center;
  white-space: nowrap;
}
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

/** A non-negative integer, supplied as a number or a base-10 digit string. */
type WholeNumber = number | `${bigint}`;
type Mark = number | string;
type ColumnExample = {
  a: WholeNumber;
  b: WholeNumber;
  sign: "+" | "−" | "×";
  answer: WholeNumber;
  /** Places are counted from the ones column, starting at zero and staying within the displayed columns. */
  topMarks?: Readonly<Record<number, Mark>>;
  partialProducts?: readonly WholeNumber[];
};

type DivisionExample = {
  a: WholeNumber;
  b: WholeNumber;
  answer: WholeNumber;
  remainder?: WholeNumber | null | "";
};

function escapeHtml(value: string | number): string {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function cell(content: string): string {
  return `<span class="worked-cell">${content}</span>`;
}

function wholeNumberDigits(value: WholeNumber, field: string): string {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
    return BigInt(value).toString();
  }
  if (typeof value === "string" && /^[0-9]+$/.test(value)) return value;
  throw new RangeError(`Worked example ${field} must be a whole number (a non-negative integer).`);
}

function digits(value: string): string {
  return Array.from(value, (digit) => cell(escapeHtml(digit))).join("");
}

/** Render a column calculation using whole numbers for operands, the answer and partial products. */
export function renderColumnExample({
  a, b, sign, answer, topMarks = {}, partialProducts = [],
}: ColumnExample): string {
  const top = wholeNumberDigits(a, "first operand");
  const bottom = wholeNumberDigits(b, "second operand");
  const result = wholeNumberDigits(answer, "answer");
  const products = partialProducts.map((product) => wholeNumberDigits(product, "partial product"));
  const columns = Math.max(top.length, bottom.length, result.length, ...products.map((product) => product.length));
  const places = Object.keys(topMarks);
  for (const place of places) {
    if (!/^(0|[1-9][0-9]*)$/.test(place) || Number(place) >= columns) {
      throw new RangeError(`Worked example topMarks key "${place}" must be a column index from 0 to ${columns - 1}.`);
    }
  }

  const markRow = places.length === 0 ? "" : Array.from({ length: columns }, (_, index) => {
    const mark = topMarks[columns - index - 1];
    if (mark === undefined) return cell("");
    const size = String(mark).length === 1 ? "worked-mark" : "worked-mark-wide";
    return cell(`<span class="${size}">${escapeHtml(mark)}</span>`);
  }).join("");

  const topRow = Array.from(top, (digit, index) => {
    const content = escapeHtml(digit);
    const borrowed = sign === "−" && topMarks[top.length - index - 1] !== undefined;
    return cell(borrowed ? `<del>${content}</del>` : content);
  }).join("");

  const partialRows = products.map((product, index) =>
    `<div class="worked-row${index === 0 ? " worked-rule" : ""}">${digits(product)}</div>`,
  ).join("");
  const label = escapeHtml(`${top} ${sign} ${bottom} = ${result}`);
  return `<div class="worked-vertical worked-stack" role="img" aria-label="${label}">
${markRow ? `<div class="worked-row worked-marks">${markRow}</div>` : ""}
<div class="worked-row">${topRow}</div>
<div class="worked-row"><span class="worked-operator">${escapeHtml(sign)}</span>${digits(bottom)}</div>
${partialRows}
<div class="worked-row worked-rule">${digits(result)}</div>
</div>`;
}

/** Render division with whole numbers. A null, undefined or empty remainder is omitted. */
export function renderDivisionExample({ a, b, answer, remainder }: DivisionExample): string {
  const dividend = wholeNumberDigits(a, "dividend");
  const divisor = wholeNumberDigits(b, "divisor");
  const quotient = wholeNumberDigits(answer, "quotient");
  const remainderDigits = remainder == null || remainder === "" ? "" : wholeNumberDigits(remainder, "remainder");
  const rest = remainderDigits ? `<div class="worked-remainder">R ${escapeHtml(remainderDigits)}</div>` : "";
  const label = escapeHtml(`${dividend} ÷ ${divisor} = ${quotient}${remainderDigits ? ` remainder ${remainderDigits}` : ""}`);
  return `<div class="worked-vertical worked-bracket" role="img" aria-label="${label}">
<div class="worked-row worked-quotient">${digits(quotient)}</div>
${rest}
<div class="worked-row worked-divisor">${digits(divisor)}</div>
<div class="worked-row worked-dividend">${digits(dividend)}</div>
</div>`;
}
