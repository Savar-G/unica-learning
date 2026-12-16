# Level 10 placement question draft (UNI-419)

Already exists in the bank engine: the placement-only draft format, the tested-topic rules, the existing assessment answer boxes, and the numeric response checks added by [Level 9 draft #1701](https://github.com/Savar-G/unica-learning/pull/1701). Level 10 depends on that PR. Every builds-on code points to a tested topic in its Level 9 draft.

## Coverage

The draft has 231 distinct checked questions and zero workbook sheets. It meets the test-only eligibility rules with 20 tested topics. Groups 1, 2 and 3 have 7, 7 and 6 tested topics. The key topics are 10-7, 10-14 and 10-20. 10-19 is a regular Group 3 topic. The [draft group config](placement-draft.json) sets Group 3’s key to 10-20, and [the ladder rules](../../../src/lib/workbook-v2-bank/ladder.ts) require the last group to end at the last topic.

The native check found no shared prompts with the archived lower-level snapshots, the planned Level 8 revision or the Level 9 draft. Release checks must use the active lower-level pins once the earlier levels are frozen. The importer requires a file outside Git.

## Rephrased for the online test

| Topic | What the child answers |
| --- | --- |
| 10-4 | The coefficient in a factor of a two-letter quadratic, treating the other letter as a parameter. |
| 10-5 | The middle coefficient of the quadratic factor in a sum or difference of cubes. |
| 10-6 | Type the complete factorization of a fourth-degree expression. Five are quadratics in x², five need a square added and subtracted, and six repeat a quadratic such as x² + 3x. Factors count in any order. An unfinished factorization is wrong. Every quadratic left in a key has no real roots, so there is one finished answer. |
| 10-7 | Simplify an algebraic fraction over a monomial. All 15 items say “Simplify.” because each denominator is a monomial. General fractions that retain a polynomial denominator need a rational-expression field. |
| 10-8 | The exact integer left after radical terms cancel. |
| 10-9 | The positive square root of a squared negative number. The case-based symbolic answers are outside this set. |
| 10-10 | The larger solution after clearing coefficients or expanding and rearranging. |
| 10-11 | The larger irrational solution rounded to the nearest hundredth. |
| 10-12 | The real part or the coefficient of i after multiplying by i. |
| 10-13 | The value of the discriminant. |
| 10-14 | The sum of the squares of the roots of a quadratic with non-integer roots, using the sum and product of the roots. |
| 10-15 | The positive x-coordinate of a solution to one linear and one quadratic equation. |
| 10-16 | The constant term of the quotient after polynomial division. |
| 10-17 | Find the remainder after polynomial division and give it in the signed number box. |
| 10-18 | The value of a for a factor of the form x − a. |
| 10-19 | The missing coefficient that makes a polynomial identity true for every x. |
| 10-20 | The least value of an expression and, in a separate question, the positive x where equality holds. |

## Held

- **10-6 three-letter expressions** and products of four linear factors plus a constant are held. The 16 fourth-degree questions count toward 10-6.
- **10-13 choice** is held. The on-screen test lacks a single-select answer form with three labelled choices and a marker for the selected kind of solution. The 10 numeric discriminant questions count toward 10-13. The offline review page includes a working example of the three choices in the [founder questions](founder-questions.md#10-ask-for-the-kind-of-solutions-as-a-choice), outside the checked bank.
- **10-19 and 10-20 proof steps beyond the numeric items** are held, including sequential expressions, a choice, or a symbolic equality condition. Covering them would need linked expression or equation answers, and a choice field where the ladder asks for one.

The offline page flags the rephrased rows and the held parts for review. Keep this draft for content review. No import or freeze is part of this PR.
