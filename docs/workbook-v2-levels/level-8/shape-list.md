# Level 8 shape list for the build track (kumon H)

From the 383 source items of the 89 Level H page records (`shape-map.json` has the same 383: 1 prints with a B2 shape today, the `story` row of 96a; 380 are one row "step not known", because code cannot tell an algebra step). This page groups them by the shape and answer kind the build track has to add. None of these shapes is in build step B2. Counts, shape names and Unica words only, no printed math. Made by a private prep script that is not in this repository (topic of each page, and the page and section it is on).

## Proposed shapes

| Shape | What it prints | Answer kind | Items | Topics | Pages |
| --- | --- | --- | --- | --- | --- |
| `alg.addBrackets` | add or take away bracketed expressions, one under the other | `expression` | 5 | 8-1 | 6a |
| `alg.addBrackets` | add or take away bracketed expressions, one under the other | `integer` | 3 | 8-1 | 6a |
| `alg.clearDenominators` | multiply a sum of fraction expressions by their common denominator and simplify | `expression` | 5 | 8-1 | 10a |
| `alg.collect` | collect like terms on one line (whole-number and fraction coefficients) | `expression` | 7 | 8-1 | 5a |
| `alg.collect` | collect like terms on one line (whole-number and fraction coefficients) | `integer` | 1 | 8-1 | 5a |
| `alg.substitute` | work out an expression for a given (negative) value | `integer` | 10 | 8-2 | 11a |
| `eq.linear` | solve a linear equation with fractions, answer x = a value | `equation-solution` | 8 | 8-2 | 16a, 18a |
| `sys2.solve` | solve a pair of linear equations (modes: add or subtract, multiply first, rearrange, clear decimals or fractions, substitute) | `solution-set` | 36 | 8-3, 8-4, 8-5, 8-6, 8-7 | 22a, 24b, 28a, 30b, 36a, 40b, 41a, 45a, 48a, 51b, 51a, 57a, 59a, 69a |
| `sys2.solveFramed` | the same with the printed working frame (boxes inside the working) | `framed-working` | 3 | 8-3, 8-4, 8-7 | 21a, 31a, 61a |
| `sys2.solveFramed` | the same with the printed working frame (boxes inside the working) | `solution-set` | 8 | 8-3, 8-6, 8-7 | 25a, 55a, 66a |
| `sys3.solve` | solve three linear equations in three letters | `solution-set` | 14 | 8-8, 8-9 | 75a, 79a, 80a, 81a, 84a, 85b, 86a, 90a |
| `non-arithmetic` | a question about the page itself, with no expression | `none` | 1 | 8-9 | 85b |
| `sys4.solve` | solve four linear equations in four letters (frame or two ways) | `solution-set` | 2 | 8-9 | 88a, 89a |
| `eq.literal` | solve an equation for x when other letters stand for numbers | `equation-solution` | 22 | 8-10 | 91a, 92a, 92b |
| `story.equation` | story with one unknown: write one equation and solve it | `quantity` | 7 | 8-10 | 96a, 98a, 99a, 100a |
| `word.expression` | write one amount as an expression of another from words | `expression` | 4 | 8-10 | 97a |
| `word.sentenceEquation` | write a sentence about a number as an equation and solve it | `equation-solution` | 16 | 8-10 | 94a, 94b, 95a |
| `story.system` | story with two unknowns: write a pair of equations and solve it | `quantity` | 16 | 8-11 | 101a, 102a, 103a, 105b, 106a, 107a, 108a, 109a, 110a |
| `mono.mul` | multiply monomials (adding exponents) | `expression` | 18 | 8-12 | 111a, 112a |
| `mono.power` | raise a monomial to a power, or a number times such a power | `expression` | 23 | 8-12 | 115a, 116a, 120a |
| `mono.div` | divide monomials (answer may be a fraction) | `expression` | 18 | 8-13 | 121a, 122a, 124a |
| `mono.div` | divide monomials (answer may be a fraction) | `integer` | 1 | 8-13 | 122a |
| `poly.divMono` | divide a polynomial by a monomial | `expression` | 7 | 8-13 | 128a |
| `poly.mulMono` | multiply polynomials by monomials and collect like terms | `expression` | 7 | 8-13 | 126a |
| `poly.mul` | multiply two polynomials, answer in descending order | `expression` | 15 | 8-14 | 131a, 135a, 137a |
| `poly.formula` | expand with the formulas (squares, sum and difference, same letter term) | `expression` | 21 | 8-15 | 142a, 145a, 148a |
| `poly.formula` | expand with the formulas (squares, sum and difference, same letter term) | `integer` | 1 | 8-15 | 142a |
| `fact.common` | take out a common factor or a common bracket | `factored-expression` | 14 | 8-16 | 151a, 154a |
| `fact.perfectSquare` | factor a perfect square trinomial (after any common factor) | `factored-expression` | 15 | 8-16 | 156a, 158a |
| `fact.diffSquares` | factor a difference of squares | `factored-expression` | 14 | 8-17 | 161a, 170a |
| `fact.trinomial` | factor a trinomial with leading coefficient one | `factored-expression` | 9 | 8-17 | 164a, 170a |
| `fact.trinomialA` | factor a trinomial with another leading coefficient | `factored-expression` | 10 | 8-18 | 171a, 175a |
| `poly.missingCoefficient` | fill in a missing coefficient of an expanded product | `integer` | 4 | 8-18 | 171a |
| `fact.bracket` | factor with a common bracket and its square, then factor what is left | `factored-expression` | 18 | 8-19 | 181a, 182a, 185a, 190a |
| `fact.substitute` | treat a repeated bracket as one letter, factor and simplify; factor fully | `factored-expression` | 20 | 8-20 | 191a, 193a, 195a, 198a |

## Answer kinds

B2 marks three answer kinds today: `whole-number`, `digit` and `quantity`. Level 8 needs six more.

| Answer kind | In B2 today | Meaning | Items | Topics |
| --- | --- | --- | --- | --- |
| `expression` | no | A finished expression with like terms collected. Accept reordered terms and apply the reduce it rule to fractional values. | 130 | 8-1, 8-10, 8-12, 8-13, 8-14, 8-15 |
| `factored-expression` | no | A fully factored expression. Accept any order of factors or terms in the factors. | 100 | 8-16, 8-17, 8-18, 8-19, 8-20 |
| `solution-set` | no | Correct values for each variable. Accept reordered assignments and apply the reduce it rule to fractions. | 60 | 8-3, 8-4, 8-5, 8-6, 8-7, 8-8, 8-9 |
| `equation-solution` | no | The isolated variable has the correct value or finished expression. If the box prints the assignment prefix, accept a bare value or the full assignment. | 46 | 8-2, 8-10 |
| `quantity` | yes | a whole number with its unit (exists in B2) | 23 | 8-10, 8-11 |
| `integer` | no | a whole number that may be negative (B2 whole-number has no minus sign) | 20 | 8-1, 8-2, 8-13, 8-15, 8-18 |
| `framed-working` | no | many small boxes inside printed working (a scaffold linked to its question) | 3 | 8-3, 8-4, 8-7 |
| `none` | no | no answer to mark | 1 | 8-9 |

## Notes for the build track

- Every answer is stored as the correct value in one notation style: superscripts for powers, and `x = 5` for an equation answer (decision of 2026-11-29). Some Level H records still write powers with a caret or give a bare number for an equation.
- A right but unreduced or improper fraction is marked right with a "reduce it" note (decision of 2026-11-29); the `fraction`, `equation-solution` and `solution-set` kinds need that rule.
- `expression` and `factored-expression` need marking that accepts the same maths in another order (terms, factors, a minus sign taken out), and flags an answer that is not fully simplified or not fully factored.
- `framed-working`: printed partial working is a scaffold linked to its question (decision of 2026-11-29). B2 has no face for it (`shape-map.md`, page features). The first sheet of several topics needs it.
- Word sheets (sheet 10 of every topic) are our own defined questions. For algebra topics most of them need `story` with letter expressions or equation answers, which the B2 `story` row cannot hold today.

## Approved answer acceptance

- Store powers with superscripts, fractions with a slash, and variable assignments with the variable and equals sign.
- Accept any order of terms, factors, or variable assignments that preserves the answer.
- Apply the Level 4 and up fraction rule inside algebra. Mark an equivalent unreduced fraction or an equivalent unexpected fraction form right with a reduce it note, except when the requested conversion is the skill.
- An unfinished answer is wrong. Require like terms collected, all available factoring completed when requested, and the requested variable isolated. Explain the missing step.
- If the box prints x =, accept either the value (5) or the complete assignment (x = 5).

The shape census describes the source items. The approved replacement on H85b uses a written solution set.
