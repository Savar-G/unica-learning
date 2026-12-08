# UNI-251: math notation drawer

`notation-sheet.png` is the synthetic sheet of `src/lib/workbook-v2/testing/notation-sheet.ts`, drawn by the pinned Typst at 150 pixels an inch: one slot for each kind of notation (stacked and inline fractions, mixed numbers, exponents, roots, inequalities, absolute value, function notation, a limit, a definite and an indefinite integral) and a word problem with notation in its line. It passes layers 1 to 3 and the PDF check, and two builds give the same bytes.

The heading, instruction and footer are the frame of the Level 3 example page. The slots are plain rectangles, because the page geometry of the higher levels is UNI-249. The look (STIX Two Math, 18-point display size) is a placeholder until the page design is chosen (T10).
