import type { Observation } from "./visuals";
export function learnerPen(svg: SVGSVGElement, observe: (event: Observation) => void) {
  let path: SVGPathElement | undefined;
  let zone: "left" | "middle" | "right" = "middle";
  let pointer: number | undefined;
  let timer: number | undefined;
  const marks = new WeakMap<SVGPathElement, Set<SVGPathElement>>();
  const objects = () => Array.from(document.querySelectorAll<SVGPathElement>("#maya-ink .counter"));
  function touched() {
    const current = objects();
    if (!current.length) return;
    const hits = new Set<SVGPathElement>();
    for (const stroke of svg.querySelectorAll("path"))
      for (const shape of marks.get(stroke) ?? []) if (current.includes(shape)) hits.add(shape);
    return hits.size;
  }
  const undo = document.querySelector<HTMLButtonElement>("#undo-ink")!;
  function notify() {
    undo.disabled = !svg.childElementCount;
    window.clearTimeout(timer);
    timer = window.setTimeout(
      () => observe({ kind: "ink", count: svg.childElementCount, zone, touched: touched() }),
      450,
    );
  }
  function draw(e: PointerEvent) {
    if (!path || pointer !== e.pointerId) return;
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    for (const shape of objects()) if (shape.isPointInFill(p) || shape.isPointInStroke(p)) marks.get(path)?.add(shape);
    zone = p.x < 166 ? "left" : p.x < 333 ? "middle" : "right";
    const d = path.getAttribute("d") || "";
    if (d.length < 24000)
      path.setAttribute("d", d + (d ? " L" : "M") + Math.round(p.x) + " " + Math.round(p.y) + (d ? "" : "l.1 .1"));
  }
  svg.onpointerdown = (e) => {
    if (pointer !== undefined || e.button !== 0) return;
    window.clearTimeout(timer);
    pointer = e.pointerId;
    svg.setPointerCapture(pointer);
    path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    marks.set(path, new Set());
    svg.append(path);
    if (svg.childElementCount > 100) svg.firstElementChild?.remove();
    draw(e);
  };
  svg.onpointermove = draw;
  svg.onlostpointercapture = (e) => {
    if (e.pointerId !== pointer) return;
    pointer = undefined;
    path = undefined;
    notify();
  };
  undo.onclick = () => {
    svg.lastElementChild?.remove();
    notify();
  };
  function clear() {
    window.clearTimeout(timer);
    path = undefined;
    pointer = undefined;
    svg.replaceChildren();
    undo.disabled = true;
  }
  document.querySelector<HTMLButtonElement>("#clear-ink")!.onclick = () => {
    clear();
    notify();
  };
  return {
    clear,
    get drawing() {
      return pointer !== undefined;
    },
  };
}
