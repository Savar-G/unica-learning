# Level 9 placement question draft (UNI-419)

Already exists in the bank engine: the Level 8 placement-only draft format, the test-only ladder path, and the checked-row and placement marking code. This draft uses those paths with original question values. The JSON uses the native bank draft schema and has zero workbook sheets.

## Coverage and review

The checked draft contains 195 distinct questions across 13 topics. The graph topics ask for numbers or points. The group ends are 9-7, 9-14 and 9-20, following Level 8's 7/7/6 split. Topic 9-19 is in Group 3. The ladder requires 9-20, the last topic, to be that group's key.

Review the small print in the graph and solid-distance prompts, especially what `b` means in the 9-12 intercept questions and the abbreviations in 9-20. The 9-7 key currently checks the constant that completes a square. Review whether it measures enough of that topic once the full set is available.

The native freeze eligibility report still fails. Five more topics need at least eight questions each, with at least two added in each of Groups 1 and 2. Use these gaps to finish the draft before release.

| Held topic | Placement limitation |
| --- | --- |
| 9-4, 9-5 | The shipped radical operation and rationalization shapes return radical answer kinds. The online test cannot accept those keys, including whole-number results recorded as radicals. The unmerged UNI-349 radical binomial and single-factor surd variants are outside this draft too. |
| 9-6, 9-8 | The quadratic shapes return solution sets. The online ordered pair asks for x and y coordinates and cannot be used for two roots of x. |
| 9-9, 9-10 | The shipped inequality shapes return inequalities or ranges, which have no placement answer form. The single greatest-integer mode in UNI-349 is outside this draft. |
| 9-19 | The distance shapes return radical answers. The proof also needs a placement shape for expressions or equations in several variables and choice boxes. |

The builds-on codes use prerequisites that are tested in the archived Level 8 snapshot and in the Level 8 revision planned ahead of Level 9. The local ownership check used archived frozen levels and the planned Level 8 candidate. Repeat it against the active pins before any import or freeze. The importer requires its input file outside every Git checkout.

Curriculum references include square roots and right triangles in [BC Mathematics 8](https://www.curriculum.gov.bc.ca/sites/curriculum.gov.bc.ca/files/curriculum/continuous-views/en_math_k-9_content.pdf), factoring and linear functions in [BC Foundations of Mathematics and Pre-calculus 10](https://curriculum.gov.bc.ca/curriculum/mathematics/10/foundations-of-mathematics-and-pre-calculus), and quadratic functions, radicals and inequalities in [BC Pre-calculus 11](https://www.curriculum.gov.bc.ca/curriculum/mathematics/11/pre-calculus).
