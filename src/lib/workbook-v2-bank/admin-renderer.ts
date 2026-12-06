import "server-only";
import { homedir } from "node:os";
import { openRenderer, projectAssets } from "@/lib/workbook-v2/render/typst";
import { vercelAssets } from "@/lib/workbook-v2/render/vercel";
import type { Renderer } from "@/lib/workbook-v2/renderer";

// The pinned Typst for the bank check and the freeze of the admin tool: the bundled program in a Vercel function (the
// route is in WORKBOOK_V2_ROUTES of next.config.ts), the installed one on a laptop (`npm run typst:install`).
export const bankRenderer = (): Promise<Renderer> =>
  openRenderer(process.env.VERCEL ? vercelAssets(process.cwd()) : projectAssets(process.cwd(), homedir(), process.platform, process.arch));
