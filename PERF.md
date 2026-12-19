# Public page performance

## Baseline

The production build at `741305a0a` served the same homepage to Chrome and visitors. The three performance-only runs gave a **100 mobile and 100 desktop** median. Separate all-category runs scored as follows.

| Path | Device | Performance | Accessibility | Best Practices | SEO | Agentic Browsing |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| / | Mobile | 99 | 94 | 96 | 69 | 67 |
| / | Desktop | 99 | 100 | 92 | 69 | 67 |
| /whats-included | Mobile | 76 | 92 | 96 | 69 | 100 |
| /whats-included | Desktop | 92 | 96 | 96 | 69 | 100 |
| /curriculum | Mobile | 89 | 100 | 96 | 66 | 100 |
| /curriculum | Desktop | 99 | 100 | 96 | 66 | 100 |
| /start | Mobile | 90 | 100 | 96 | 66 | 100 |
| /start | Desktop | 100 | 100 | 96 | 66 | 100 |
| /start/test | Mobile | 89 | 96 | 96 | 66 | 100 |
| /start/test | Desktop | 100 | 96 | 96 | 66 | 100 |

The main navigation, Learn links and assessment signup path on [Unica Learning](https://unicalearning.com/) determined the seven key pages. Pricing and FAQ also have homepage anchors. The scope ends at signed-out form validation.

| Path | Mobile runs | Median | Desktop runs | Median |
| --- | --- | ---: | --- | ---: |
| / | 99, 100, 100 | 100 | 100, 100, 100 | 100 |
| /whats-included | 76, 94, 77 | 77 | 91, 92, 92 | 92 |
| /curriculum | 90, 89, 90 | 90 | 99, 99, 100 | 99 |
| /pricing | 100, 100, 100 | 100 | 100, 100, 100 | 100 |
| /math-assessment | 100, 100, 99 | 100 | 100, 100, 100 | 100 |
| /sample-report | 100, 100, 100 | 100 | 100, 100, 100 | 100 |
| /start | 96, 95, 95 | 95 | 100, 100, 100 | 100 |
| /start/test | 90, 90, 90 | 90 | 100, 100, 100 | 100 |

## Method

Windows, Node 22.23.5, Chrome 159, Lighthouse 13.9.1 with its default mobile and desktop presets. Run `npm run build` with `NEXT_BUILD_SKIP_TYPECHECK=1` as on Vercel, then `npm run start -- -H 127.0.0.1 -p 3197`. Set `NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3197`, both Supabase URLs to loopback port 54321 and the public key to a dummy value. No credentials, indexing or production switches. Local SEO reflects noindex. Vercel Analytics and Speed Insights URLs return 404 on next start, affecting local Best Practices.

Use `bash scripts/perf/lh.sh http://127.0.0.1:3197/ .lh/home` per URL, with a distinct output directory for each batch. On Windows without Bash on PATH, the same Lighthouse CLI flags ran from PowerShell. Omit `--only-categories=performance` for a separate full report. Raw local JSON files live in `.lh/before`. A preliminary tool check used Lighthouse 13.7.0 and is excluded from the results.

Install the isolated test runner with `npm install --prefix scripts/perf --no-save --package-lock=false @playwright/test@1.65.0` and run `node scripts/perf/node_modules/playwright/cli.js install chromium --only-shell`. Set `URL=http://127.0.0.1:3197` and run `node scripts/perf/node_modules/playwright/cli.js test scripts/perf --workers=2 --output=.lh/results`. The Windows baselines in `866481fbe` passed twice without updates. Full-page screenshots cover 390 × 844 and 1440 × 900 with animations disabled and a maximum changed pixel ratio of 0.001. The test loads hidden responsive images after scrolling because they never intersect the viewport. No masks.

## Stack and findings

The lockfile pins Next.js 16.5.2 and React 19.3.1. The bundled [production checklist](https://nextjs.org/docs/app/guides/production-checklist) recommends static rendering, route-level splitting and testing with next start. The homepage already uses [self-hosted fonts](https://nextjs.org/docs/app/api-reference/components/font) and an [eager hero image](https://nextjs.org/docs/app/api-reference/components/image). [Vercel image optimization](https://vercel.com/docs/image-optimization) uses the configured formats and widths. Keep the original workbook pixels and preserve caching of shared stylesheets.

The homepage render-blocking audit estimated a 600 ms saving on the first run, but both medians are already 100. On Curriculum, the lead paragraph waits for hydration and an intersection observer before its entrance starts. Mobile median LCP was 3.62 s. On What's Included the desktop heading had the same dependency. Mobile reported a workbook face below the fold as LCP in all three runs, with 6.16 s median LCP and 2.37 MB transferred. Inspect the initial layout and competing requests on this page.

## Experiments

1. Started the two above-the-fold marketing entrances in CSS with the original 18 px movement, easing, 700 ms fade and 800 ms translation. Kept after 14 screenshots and both walkthroughs passed. Curriculum scored 90/100 and What's Included 79/92. Chrome's median observed LCP for the Curriculum lead fell from 1,149 to 957 ms and for the desktop What's Included heading from 1,214 to 1,068 ms. The simulated Curriculum mobile LCP stayed at 3.62 s.

PageSpeed revealed that the deployed /start redirects to /start/test. The default local server shows the earlier signup form. A second loopback server with `ASSESSMENT_V2_ENABLED=on` and `PLACEMENT_URL=http://127.0.0.1:3198` covers the deployed flow. Its extra baseline was recorded and rechecked before touching assessment code, after the unrelated marketing entrance change. It checks name and grade selection, the rules screen and retaining input on Back without creating an attempt.

2. Moved the tutor redirect path into the small desk guard module. Importing it from the desk implementation pulled workbook and tutoring logic into signup. Script transfers dropped from 755,713 to 579,764 bytes in the first mobile run. Median mobile blocking time fell from 247 to 161 ms and performance rose from 95 to 98. All 18 checks passed.

3. Imported the report link target from the existing report-anchors module. The report-view import loaded the assessment bank. Signup now transfers 421,046 script bytes, down another 158,718 bytes. Median blocking time fell from 161 to 49.5 ms. All three mobile scores reached 100 and all 18 checks passed.

4. Enabled native lazy loading for the lower scan, dashboard and summary illustrations. The assessment previews stayed eager. Mobile transfers fell from 2.37 to 2.08 MB, median LCP from 5.64 to 4.14 s and scores rose from 79/92 to 86/97. All 18 checks passed, including switching dashboards.

5. Used Next.js [getImageProps](https://nextjs.org/docs/app/api-reference/components/image#background-css) for the two halves of each workbook sheet at quality 90. The ten sheets totalled 296,486 bytes as AVIF, down from 788,259 as JPEG. Mobile also fetched two original JPEGs for other illustrations. Median scores rose from 86/97 to 94/98. Mobile runs were 94, 94, 79 with median LCP 3.1 s. Desktop ran 98 three times. All 18 checks passed.

6. Reverted horizontal clipping of the mockups. Frame sampling showed a 412 px viewport briefly becoming 1,120 px wide before the reader scales. Clipping fixed that and reduced initial transfers, but changed the mobile LCP candidate from the workbook to the fading headline. All 18 checks passed, yet performance regressed to 77/98 with 6.65 s simulated mobile LCP. The original transient zoom remains.

7. Kept the default Next.js quality of 75 after all 18 checks passed. The ten workbook sheets now total 259,389 bytes, down another 37,097 bytes. Mobile scored 95, 95, 80 with median LCP 2.9 s. Desktop stayed at 98 on all three runs. Both full audits preserved the other categories.

## Deployed site

These are individual Google PageSpeed Insights runs against the existing deployment on December 19, 2026. The public API returned HTTP 429, so the links open Google's web reports. They used Lighthouse 13.8.0. Google had insufficient CrUX data for field metrics. No changes were deployed.

| Public page | Mobile | Desktop |
| --- | ---: | ---: |
| Home | [100](https://pagespeed.web.dev/analysis/https-unicalearning-com/rurw975po33edwjn2kg63o?form_factor=mobile) | [99](https://pagespeed.web.dev/analysis/https-unicalearning-com/rurw975po33edwjn2kg63o?form_factor=desktop) |
| What's Included | [90](https://pagespeed.web.dev/analysis/https-unicalearning-com-whats-included/cr2aoq4cw2irizhs22wcpc?form_factor=mobile) | [93](https://pagespeed.web.dev/analysis/https-unicalearning-com-whats-included/cr2aoq4cw2irizhs22wcpc?form_factor=desktop) |
| Curriculum | [96](https://pagespeed.web.dev/analysis/https-unicalearning-com-curriculum/b3jql78d7urbq07ykkrluh?form_factor=mobile) | [99](https://pagespeed.web.dev/analysis/https-unicalearning-com-curriculum/b3jql78d7urbq07ykkrluh?form_factor=desktop) |
| Start, redirected to placement | [96](https://pagespeed.web.dev/analysis/https-unicalearning-com-start/9r9hz7kgqpik4xszcu9rs3?form_factor=mobile) | [99](https://pagespeed.web.dev/analysis/https-unicalearning-com-start/9r9hz7kgqpik4xszcu9rs3?form_factor=desktop) |
| Pricing | [100](https://pagespeed.web.dev/analysis/https-unicalearning-com-pricing/ydunzfadouzts8xl1ka7lg?form_factor=mobile) | [100](https://pagespeed.web.dev/analysis/https-unicalearning-com-pricing/ydunzfadouzts8xl1ka7lg?form_factor=desktop) |
| Math assessment | [99](https://pagespeed.web.dev/analysis/https-unicalearning-com-math-assessment/6wi8i0gxh3mkabo6jkcxg1?form_factor=mobile) | [100](https://pagespeed.web.dev/analysis/https-unicalearning-com-math-assessment/6wi8i0gxh3mkabo6jkcxg1?form_factor=desktop) |
| Sample report | [99](https://pagespeed.web.dev/analysis/https-unicalearning-com-sample-report/z4a69f7fkzyioiz7ewkzuv?form_factor=mobile) | [100](https://pagespeed.web.dev/analysis/https-unicalearning-com-sample-report/z4a69f7fkzyioiz7ewkzuv?form_factor=desktop) |

The public homepage's desktop run recorded 120 ms blocking time compared with zero in the three local desktop runs. What's Included varied by more than three seconds of mobile LCP in the local baseline alone. Network conditions, Vercel services and Lighthouse versions differ. The public reports measure the pre-change pages.
