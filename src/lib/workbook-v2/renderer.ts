import type { DrawnText, PageModel, Position } from "./contract";

export class RenderError extends Error {}

export interface Report { positions: Position[]; texts: DrawnText[] }

export interface Rendering extends Report {
  pdf: Uint8Array;
  images: Uint8Array[];
}

export interface Renderer {
  identity: { typst: string; program: string; template: string; fonts: Readonly<Record<string, string>> };
  render(pages: readonly PageModel[]): Promise<Rendering>;
  images(pages: readonly PageModel[]): Promise<Uint8Array[]>;
  report(pages: readonly PageModel[]): Promise<Report>;
}
