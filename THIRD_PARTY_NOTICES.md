# Third-party notices

Software and fonts that the workbook renderer (#309, `src/lib/workbook-render.ts`) runs or embeds in what it makes.
The render function's deployment carries this file and the packages' own licence files
(`outputFileTracingIncludes` in `next.config.ts`).

| Part | Used for | Licence |
|---|---|---|
| Chromium (the browser inside `@sparticuz/chromium`) | Lays out and prints workbook pages on Vercel | BSD 3-Clause, with the notices of its third-party parts: https://chromium.googlesource.com/chromium/src/+/main/LICENSE and https://source.chromium.org/chromium/chromium/src/+/main:third_party/ |
| `@sparticuz/chromium` | Packs Chromium for serverless functions | MIT (`node_modules/@sparticuz/chromium/LICENSE`) |
| `puppeteer-core` | Drives Chromium | Apache 2.0 (https://github.com/puppeteer/puppeteer/blob/main/LICENSE) |
| `qrcode` | Makes each page's QR code | MIT (`node_modules/qrcode/license`) |
| `jsqr` | Reads each page's QR code back from its image | Apache 2.0 (`node_modules/jsqr/LICENSE`) |
| `sharp` (and libvips) | Crops page images to read the QR code | Apache 2.0 (`node_modules/sharp/LICENSE`); libvips LGPL 3.0 or later |
| Geist and Geist Mono (`src/ds/fonts`) | Embedded in the workbook PDF and page images | SIL Open Font License 1.1 (https://github.com/vercel/geist-font/blob/main/OFL.txt) |
| Geist and Geist Mono, v1.9.2 (`src/lib/workbook-v2/render/fonts`) | Embedded in the PDF and page images of the v2 workbook engine | SIL Open Font License 1.1 (`src/lib/workbook-v2/render/fonts/OFL.txt`) |
| STIX Two Math 2.13 b171 (`src/lib/workbook-v2/render/fonts/STIXTwoMath-Regular.otf`) | Embedded in the PDF and page images of the v2 workbook engine | SIL Open Font License 1.1 (`src/lib/workbook-v2/render/fonts/STIX-OFL.txt`, https://github.com/stipub/stixfonts) |
| Typst (installed by `npm run typst:install`, not in the repository) | Draws the pages of the v2 workbook engine | Apache 2.0 (https://github.com/typst/typst/blob/main/LICENSE) |
| T3 Code's agent instructions and tool descriptions (`scripts/agent-eval/system.md`, `mock-tools.json`) | Replay an agent's working conditions in the agent eval; not shipped | MIT (https://github.com/pingdotgg/t3code/blob/main/LICENSE) |
