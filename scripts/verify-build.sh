#!/usr/bin/env bash
set -euo pipefail
node scripts/synthetic-probe.mjs
npm run typst:stage
node scripts/synthetic-build.mjs
node scripts/trace-guard.mjs
npm run voice:build
node --conditions=react-server worker/maya-voice/dist/main.mjs
node -e "require('./.next/server/app/api/workbook-v2-publish/route.js')"
node --input-type=module -e "import {runScript} from './scripts/run-script.mjs'; await runScript('scripts/build-receipt.ts')"
