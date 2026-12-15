export interface Rect { x: number; y: number; w: number; h: number }

export const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

export function pagePixels(rect: Rect, paper: { w: number; h: number }, image: { width: number; height: number }) {
  const x = image.width / paper.w, y = image.height / paper.h;
  return { x: rect.x * x, y: rect.y * y, width: rect.w * x, height: rect.h * y };
}
