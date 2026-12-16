# Level 9 placement question draft (UNI-419)

Already exists in the bank engine: the Level 8 placement-only draft format, the test-only ladder path, and the checked-row and placement marking code. This draft uses those paths with original question values and zero workbook sheets.

## Coverage and review

The native eligibility report passes with 306 distinct checked questions across all 20 topics. Groups 1, 2 and 3 have 7, 7 and 6 tested topics. The group ends are 9-7, 9-14 and 9-20. Topic 9-19 is in Group 3. The ladder requires 9-20, the last topic, to be that group's key.

The draft uses the existing one-number box for the following rephrased questions. The workbook shape computes and independently checks the complete key before the placement row takes the requested number from it.

| Topic | Placement question |
| --- | --- |
| 9-4 | Multiply square roots or expand conjugates whose exact result is an integer. |
| 9-5 | Give the coefficient of the radical after rationalizing a fraction whose denominator has a square factor, or simplify a sum divided by a square root to an integer. |
| 9-6 | Give the larger root of a factorable quadratic. |
| 9-8 | Give the larger root of a quadratic with irrational solutions, rounded to the nearest hundredth. |
| 9-9 | Give the greatest or least integer that satisfies a linear inequality. |
| 9-10 | Count the integers that satisfy both bounds. |
| 9-19 | Give the exact integer distance between two points, including fractional coordinates. The proof is held. |

The 9-19 proof would need independently marked expression or equation boxes for multiple variables and powers, plus a choice for each reason. Full symbolic radical answers, complete sets of quadratic roots, and inequalities or ranges would need corresponding online answer forms if required later.

The 2026-12-13 revision replaces four guessable denominator prompts with seven coefficient prompts with square factors under the denominator radicals in 9-5. Topic 9-7 keeps seven missing-constant questions and adds eight vertices of expanded quadratics with a leading coefficient of one-half, using x-coordinates −2, −1, 2 and 3 and integer y-coordinates. In 9-17 the child uses the line equation to find the shared y-coordinate. The revision also asks for decimal answers on non-integer roots in 9-6, clarifies the constants in 9-9, uses slopes −2, −1, 1 and 2 for the line through two points in 9-13, and the right triangle in 9-18. Review the shorthand for `b` in 9-12 and the abbreviations in 9-20.

The native ownership check against archived frozen levels and the planned Level 8 revision found zero shared questions. Every builds-on link points to a tested Level 8 topic in the archived snapshot and planned revision. Repeat the check against the active pins before release. The importer requires its input file outside every Git checkout.

Curriculum references include square roots and right triangles in [BC Mathematics 8](https://www.curriculum.gov.bc.ca/sites/curriculum.gov.bc.ca/files/curriculum/continuous-views/en_math_k-9_content.pdf), factoring and linear functions in [BC Foundations of Mathematics and Pre-calculus 10](https://curriculum.gov.bc.ca/curriculum/mathematics/10/foundations-of-mathematics-and-pre-calculus), and quadratic functions, radicals and inequalities in [BC Pre-calculus 11](https://curriculum.gov.bc.ca/curriculum/mathematics/11/pre-calculus).

## Graph reading

Topics 9-11 to 9-17 each have one graph-reading row, 83 questions in all. The child reads a drawn graph and types one number or an x and y pair. [The level notes](README.md#graph-reading-items-bank-v2) list the seven shapes.

| Topic | Text questions | Graph questions |
| --- | --- | --- |
| 9-11 | 9 | 10 |
| 9-12 | 10 | 12 |
| 9-13 | 8 | 10 |
| 9-14 | 16 | 15 |
| 9-15 | 12 | 12 |
| 9-16 | 14 | 12 |
| 9-17 | 12 | 12 |

The test picks at random within a topic, so each row is about as large as the topic's text questions. Widest limits would crowd out the algebra. The prompt wording drops the printed answer blank, which a report would otherwise show after the question mark.

## Verification

The placement regression tests cover strict and inclusive integer bounds, the larger exact and rounded roots, and refusal of incompatible shapes, answer forms or keys. They also require the independent shape check to pass before a numeric response is accepted.

The offline review shows the 223 text questions through the child question component. It flags the seven rephrased topics and the 9-19 proof hold for review.
