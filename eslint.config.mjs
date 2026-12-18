import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import unicaComments from "./scripts/comment-lint-plugin.mjs";

const SCRIPTS_IMPORT_PATTERN = {
  group: ["../scripts/*", "../../scripts/*", "../../../scripts/*", "../../../../scripts/*"],
  message: "Do not import from scripts/ inside src/; move reusable helpers into src/lib/ so scripts/ stays decoupled from the web build.",
};

const WORKER_AND_SHARED_DOMAIN_FILES = [
  "worker/maya-voice/src/**/*.{ts,tsx,mts}",
  "scripts/workbook-worker.ts",
  "scripts/retention-worker.ts",
  "src/ds/**/*.{ts,tsx}",
  "src/lib/supabase-admin.ts",
  "src/lib/family-retention-node.ts",
  "src/lib/family-deletion-client.ts",
  "src/lib/family-deletion-store.ts",
  "src/lib/retention-stripe.ts",
  "src/lib/card-reconcile-server.ts",
  "src/lib/maya/**/*.{ts,tsx}",
  "src/lib/maya-*.ts",
  "src/lib/maya.ts",
  "src/lib/board/**/*.{ts,tsx}",
  "src/lib/board-*.ts",
  "src/lib/board.ts",
  "src/lib/workbook-curriculum/**/*.{ts,tsx}",
  "src/lib/workbook-worker.ts",
  "src/lib/workbook-ai.ts",
  "src/lib/workbook-job*.ts",
  "src/lib/workbook-plan*.ts",
  "src/lib/workbook-render*.ts",
  "src/lib/workbook-generator*.ts",
  "src/lib/workbook-template*.ts",
  "src/lib/assessment/**/*.{ts,tsx}",
  "src/lib/question-package*.ts",
  "src/lib/learning-events*.ts",
  "src/lib/database*.ts",
  "src/lib/lower-placement.ts",
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}"],
    ignores: ["src/lib/database.types.ts", "src/lib/database.checks.ts"],
    plugins: {
      "unica-comments": unicaComments,
    },
    rules: {
      "unica-comments/no-unnecessary-comments": "error",
    },
  },
  {
    files: ["src/**/*.{ts,tsx,mts}"],
    ignores: ["**/*.test.{ts,tsx,mts}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@/lib/workbook-review-days",
              message: "workbook-review-days is only for review sample scripts; production workbook plans must not import it.",
            },
            {
              name: "./workbook-review-days",
              message: "workbook-review-days is only for review sample scripts; production workbook plans must not import it.",
            },
          ],
          patterns: [SCRIPTS_IMPORT_PATTERN],
        },
      ],
    },
  },
  {
    files: ["src/**/*.test.{ts,tsx,mts}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [SCRIPTS_IMPORT_PATTERN],
        },
      ],
    },
  },
  {
    files: ["src/lib/assessment/**/*.{ts,tsx}", "src/lib/assessment-v2/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "Math",
          property: "random",
          message: "Use the seeded RNG instead of Math.random in the assessment core.",
        },
      ],
    },
  },
  {
    files: ["src/lib/maya-gate/word-count.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/lib/maya", "@/lib/maya/*", "../maya", "../maya/*"],
              message: "word-count.ts is an independent saved-output audit and must not import from src/lib/maya/.",
            },
            SCRIPTS_IMPORT_PATTERN,
          ],
        },
      ],
    },
  },
  {
    files: WORKER_AND_SHARED_DOMAIN_FILES,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@sentry/nextjs",
              message: "Shared domain, design-system, and worker modules must not import @sentry/nextjs; use @sentry/node or runtime-agnostic monitoring helpers.",
            },
          ],
          patterns: [
            {
              group: ["next", "next/*"],
              message: "Shared domain, design-system, and worker modules must not import Next.js runtime APIs (keep Next.js coupling in src/app or *-server.ts adapters).",
            },
            SCRIPTS_IMPORT_PATTERN,
          ],
        },
      ],
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".design/**",
    ".claude/**",
    ".agents/**",
    ".design-sync/**",
    "src/vendor/**",
  ]),
]);

export default eslintConfig;
