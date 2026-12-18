export type Point = [number, number];

export interface GlyphSet {
  name: string;
  strokes(char: string): readonly (readonly Point[])[] | null;
}

export const OWNED_GLYPHS: Readonly<Record<string, readonly (readonly Point[])[]>> = {
  "-": [[[0.22, 0.5], [0.78, 0.5]]],
  "−": [[[0.22, 0.5], [0.78, 0.5]]],
  "✓": [[[0.18, 0.55], [0.4, 0.8], [0.84, 0.15]]],
};
