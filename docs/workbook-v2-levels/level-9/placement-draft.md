# Level 9 placement question draft (UNI-419)

Already exists in the bank engine: the Level 8 placement-only draft format, the test-only ladder path, and the checked-row and placement marking code. This draft uses those paths with original question values and zero workbook sheets.

## Coverage and review

The native eligibility report passes with 220 distinct checked questions across all 20 topics. Groups 1, 2 and 3 have 7, 7 and 6 tested topics. The group ends are 9-7, 9-14 and 9-20. Topic 9-19 is in Group 3. The ladder requires 9-20, the last topic, to be that group's key.

The draft uses the existing one-number box for the following rephrased questions. The workbook shape computes and independently checks the complete key before the placement row takes the requested number from it.

| Topic | Placement question |
| --- | --- |
| 9-4 | Multiply square roots or expand conjugates whose exact result is an integer. |
| 9-5 | Give the denominator after rationalizing, or simplify a sum divided by a square root to an integer. |
| 9-6 | Give the larger root of a factorable quadratic. |
| 9-8 | Give the larger root of a quadratic with irrational solutions, rounded to the nearest hundredth. |
| 9-9 | Give the greatest or least integer that satisfies a linear inequality. |
| 9-10 | Count the integers that satisfy both bounds. |
| 9-19 | Give the exact integer distance between two points, including fractional coordinates. The proof is held. |

The 9-19 proof would need independently marked expression or equation boxes for multiple variables and powers, plus a choice for each reason. Full symbolic radical answers, complete sets of quadratic roots, and inequalities or ranges would need corresponding online answer forms if required later.

Review the shorthand in the graph and solid-distance prompts, especially what `b` means in 9-12 and the abbreviations in 9-20. Review 9-7's coverage of completing the square and the rephrased topics in the table.

The native ownership check against archived frozen levels and the planned Level 8 revision found zero shared questions. Every builds-on link points to a tested Level 8 topic in the archived snapshot and planned revision. Repeat the check against the active pins before release. The importer requires its input file outside every Git checkout.

Curriculum references include square roots and right triangles in [BC Mathematics 8](https://www.curriculum.gov.bc.ca/sites/curriculum.gov.bc.ca/files/curriculum/continuous-views/en_math_k-9_content.pdf), factoring and linear functions in [BC Foundations of Mathematics and Pre-calculus 10](https://curriculum.gov.bc.ca/curriculum/mathematics/10/foundations-of-mathematics-and-pre-calculus), and quadratic functions, radicals and inequalities in [BC Pre-calculus 11](https://curriculum.gov.bc.ca/curriculum/mathematics/11/pre-calculus).

## Resume (parked)

The content and native eligibility check are complete for 9-4, 9-5, 9-6, 9-8, 9-9, 9-10 and 9-19 distance. All 20 topics are tested. Only the 9-19 proof is held.

Next step: add focused regression cases for rejected numeric projections and for the strict and inclusive integer bounds and rounded root. Regenerate the offline review page at the same path from this draft, replacing the old hold notes with the rephrasing table above and the proof hold. Then update the draft PR body, respond to Greptile's earlier coverage note and request a review of the new head. Keep the PR in draft and wait for the separate release approvals.

At park, ESLint, typecheck, `check:fast` and 133 focused tests passed. No focused test was red.
