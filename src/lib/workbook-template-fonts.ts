import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { TemplateFonts } from "@/lib/workbook-template-fixed";

export async function fixedTemplateFonts(): Promise<TemplateFonts> {
  const dir = join(process.cwd(), "src/ds/fonts");
  const [sans, mono] = await Promise.all([readFile(join(dir, "Geist.woff2")), readFile(join(dir, "GeistMono.woff2"))]);
  return { sans, mono };
}
