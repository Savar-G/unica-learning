import "server-only";
import { homedir } from "node:os";
import { openRenderer, projectAssets } from "@/lib/workbook-v2/render/typst";
import { vercelAssets } from "@/lib/workbook-v2/render/vercel";
import type { Renderer } from "@/lib/workbook-v2/renderer";

export const bankRenderer = (): Promise<Renderer> =>
  openRenderer(process.env.VERCEL ? vercelAssets(process.cwd()) : projectAssets(process.cwd(), homedir(), process.platform, process.arch));
