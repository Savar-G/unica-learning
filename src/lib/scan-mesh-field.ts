const MESH_NEIGHBOURS = 2;

export interface Anchor { i: number; j: number; dx: number; dy: number; s: [number, number, number] }

export function agreeing(anchors: readonly Anchor[], tolerance: number): Anchor[] {
  let kept = [...anchors];
  for (let round = 0; round < 2; round++) {
    const at = new Map(kept.map((k) => [`${k.i},${k.j}`, k]));
    const median = (v: number[]) => { const s = [...v].sort((p, q) => p - q), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
    kept = kept.filter((k) => {
      for (const reach of [1, 2]) {
        const near: Anchor[] = [];
        for (let dj = -reach; dj <= reach; dj++) for (let di = -reach; di <= reach; di++) {
          const o = (di || dj) ? at.get(`${k.i + di},${k.j + dj}`) : undefined;
          if (o) near.push(o);
        }
        if (near.length < MESH_NEIGHBOURS) continue;
        const ex = k.dx - median(near.map((o) => o.dx)), ey = k.dy - median(near.map((o) => o.dy));
        return Math.sqrt(Math.max(0, k.s[0] * ex * ex + 2 * k.s[1] * ex * ey + k.s[2] * ey * ey)) <= tolerance;
      }
      return false;
    });
  }
  return kept;
}

function filled(columns: number, rows: number, anchors: readonly Anchor[]): { dx: Float64Array; dy: Float64Array } {
  const dx = new Float64Array(columns * rows), dy = new Float64Array(columns * rows), known = new Uint8Array(columns * rows);
  for (const k of anchors) { const at = k.j * columns + k.i; dx[at] = k.dx; dy[at] = k.dy; known[at] = 1; }
  for (let left = columns * rows - anchors.length; left > 0;) {
    const now = known.slice();
    let added = 0;
    for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
      const at = j * columns + i;
      if (now[at]) continue;
      let sx = 0, sy = 0, n = 0;
      for (let b = Math.max(0, j - 1); b <= Math.min(rows - 1, j + 1); b++) for (let c = Math.max(0, i - 1); c <= Math.min(columns - 1, i + 1); c++) {
        if (now[b * columns + c]) { sx += dx[b * columns + c]; sy += dy[b * columns + c]; n++; }
      }
      if (n) { dx[at] = sx / n; dy[at] = sy / n; known[at] = 1; added++; }
    }
    if (!added) break;
    left -= added;
  }
  return { dx, dy };
}

const MESH_STIFFNESS = 0.005;
const MESH_BENDING = 0.2;
const MESH_SWEEPS = 200;

export function smoothField(columns: number, rows: number, anchors: readonly Anchor[]): { dx: Float64Array; dy: Float64Array } {
  const { dx, dy } = filled(columns, rows, anchors);
  const data = new Array<Anchor | undefined>(dx.length);
  for (const k of anchors) data[k.j * columns + k.i] = k;
  for (let sweep = 0; sweep < MESH_SWEEPS; sweep++) {
    for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
      const at = j * columns + i;
      let n = 0, sx = 0, sy = 0;
      if (j > 0) { sx += dx[at - columns]; sy += dy[at - columns]; n++; }
      if (j + 1 < rows) { sx += dx[at + columns]; sy += dy[at + columns]; n++; }
      if (i > 0) { sx += dx[at - 1]; sy += dy[at - 1]; n++; }
      if (i + 1 < columns) { sx += dx[at + 1]; sy += dy[at + 1]; n++; }
      let diagonal = MESH_STIFFNESS * n, r1 = MESH_STIFFNESS * sx, r2 = MESH_STIFFNESS * sy;
      for (let axis = 0; axis < 2; axis++) {
        const stride = axis === 0 ? 1 : columns;
        const position = axis === 0 ? i : j, size = axis === 0 ? columns : rows;
        for (let offset = -1; offset <= 1; offset++) {
          if (position + offset < 1 || position + offset + 1 >= size) continue;
          const center = at + offset * stride, first = center - stride, last = center + stride;
          const w = offset === 0 ? -2 : 1;
          let ox = 0, oy = 0;
          if (first !== at) { ox += dx[first]; oy += dy[first]; }
          if (center !== at) { ox += -2 * dx[center]; oy += -2 * dy[center]; }
          if (last !== at) { ox += dx[last]; oy += dy[last]; }
          diagonal += MESH_BENDING * w * w;
          r1 -= MESH_BENDING * w * ox; r2 -= MESH_BENDING * w * oy;
        }
      }
      let a11 = diagonal, a12 = 0, a22 = diagonal;
      const k = data[at];
      if (k) {
        a11 += k.s[0]; a12 += k.s[1]; a22 += k.s[2];
        r1 += k.s[0] * k.dx + k.s[1] * k.dy; r2 += k.s[1] * k.dx + k.s[2] * k.dy;
      }
      const det = a11 * a22 - a12 * a12;
      if (det <= 1e-12) continue;
      dx[at] = (a22 * r1 - a12 * r2) / det; dy[at] = (a11 * r2 - a12 * r1) / det;
    }
  }
  return { dx, dy };
}
