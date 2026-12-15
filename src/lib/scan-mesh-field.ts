// The field of shifts of a sheet that bends in a photo: the patches of print that placed themselves (anchors), those
// that their neighbours agree with, and the smooth shift at every node of the mesh that follows them (scan-calibration).

/**
 * And only when its neighbours agree: at least this many of the patches around it placed themselves, and it sits within
 * this many grid pixels of their median. One sheet bends smoothly; a patch that found some other print does not.
 */
const MESH_NEIGHBOURS = 2;

/**
 * A patch that placed itself: its node, its shift, and how much its print says in each direction (its structure tensor
 * [xx, xy, yy], scaled so its stronger direction is 1). A patch of one straight line says where it is across the line
 * only: along the line it matches anywhere.
 */
export interface Anchor { i: number; j: number; dx: number; dy: number; s: [number, number, number] }

/** The anchors their neighbours agree with: one sheet bends smoothly, and a patch that found other print stands alone. */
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
        // Measured in the directions the patch's print says something about.
        const ex = k.dx - median(near.map((o) => o.dx)), ey = k.dy - median(near.map((o) => o.dy));
        return Math.sqrt(Math.max(0, k.s[0] * ex * ex + 2 * k.s[1] * ex * ey + k.s[2] * ey * ey)) <= tolerance;
      }
      return false;
    });
  }
  return kept;
}

/** A shift at every node: the anchors' own, and from the nearest anchors for a node without one. */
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

/** How stiff the sheet is between nodes, against what each patch says: a sheet bends smoothly, and one patch cannot fold it. */
const MESH_STIFFNESS = 0.005;
/** How much a sheet resists bending between nodes, against what each patch says. */
const MESH_BENDING = 0.2;
const MESH_SWEEPS = 200;

/**
 * The smooth shift at every node that best follows the anchors, each in the directions its print says something about,
 * with the sheet's stiffness between neighbouring nodes. A node with no anchor follows its neighbours; a patch of one line
 * moves the sheet only across that line.
 */
export function smoothField(columns: number, rows: number, anchors: readonly Anchor[]): { dx: Float64Array; dy: Float64Array } {
  const { dx, dy } = filled(columns, rows, anchors);
  const data = new Map(anchors.map((k) => [k.j * columns + k.i, k]));
  for (let sweep = 0; sweep < MESH_SWEEPS; sweep++) {
    for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
      const at = j * columns + i;
      let n = 0, sx = 0, sy = 0;
      for (const [b, c] of [[j - 1, i], [j + 1, i], [j, i - 1], [j, i + 1]]) {
        if (b < 0 || c < 0 || b >= rows || c >= columns) continue;
        sx += dx[b * columns + c]; sy += dy[b * columns + c]; n++;
      }
      let a11 = MESH_STIFFNESS * n, a12 = 0, a22 = MESH_STIFFNESS * n, r1 = MESH_STIFFNESS * sx, r2 = MESH_STIFFNESS * sy;
      // Bending: each run of three nodes in a row or a column that holds this node wants to stay straight, so a sheet's
      // curl carries on past the last patch that placed itself instead of flattening out.
      for (const [di, dj] of [[1, 0], [0, 1]]) for (const c of [-1, 0, 1]) {
        const ci = i + c * di, cj = j + c * dj;
        if (ci - di < 0 || cj - dj < 0 || ci + di >= columns || cj + dj >= rows) continue;
        const w = c === 0 ? -2 : 1;
        let ox = 0, oy = 0;
        for (const [m, wm] of [[-1, 1], [0, -2], [1, 1]] as const) {
          const at2 = (cj + m * dj) * columns + ci + m * di;
          if (at2 === at) continue;
          ox += wm * dx[at2]; oy += wm * dy[at2];
        }
        a11 += MESH_BENDING * w * w; a22 += MESH_BENDING * w * w; r1 -= MESH_BENDING * w * ox; r2 -= MESH_BENDING * w * oy;
      }
      const k = data.get(at);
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
