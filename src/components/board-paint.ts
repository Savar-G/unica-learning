export const INK = "#1f1c19";

export interface PaintStroke {
  erase: boolean;
  w: number;
  pts: readonly (readonly [number, number, ...number[]])[];
}

export function paint(ctx: CanvasRenderingContext2D, s: PaintStroke, width: number, scale = 1, from = 0) {
  if (s.pts.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = s.erase ? "destination-out" : "source-over";
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = s.w * scale;
  if (s.pts.length === 1) {
    const [x, y] = s.pts[0];
    ctx.beginPath();
    ctx.arc(x * width, y * width, (s.w * scale) / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const start = Math.max(0, from - 1);
    ctx.beginPath();
    ctx.moveTo(s.pts[start][0] * width, s.pts[start][1] * width);
    for (let i = start + 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i][0] * width, s.pts[i][1] * width);
    ctx.stroke();
  }
  ctx.restore();
}
