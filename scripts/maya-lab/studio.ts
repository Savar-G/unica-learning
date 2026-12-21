import { learnerPen } from "./ink";
import { mathSketch, numberLine, trace } from "./sketch";
import { bridge, surface, toolsFor, type Visual, type Observation, type Style } from "./visuals";
import { counts, type Lesson, type Move } from "./lesson";

export const paper = `
<div id="studio">
 <div class="tools">
   <div id="views" aria-label="Representation" role="group">
    <button id="paper-view">Pen</button><button id="object-view">Blocks</button><button id="jump-view">Jumps</button>
   </div>
   <div id="ink-tools"><button id="undo-ink" disabled>Undo ink</button><button id="clear-ink">Clear ink</button></div>
 </div>
 <div id="sheet">
   <svg id="maya-ink" viewBox="0 0 500 290" role="img" aria-label="Maya’s drawing"></svg>
   <svg id="my-ink" viewBox="0 0 500 290" aria-label="Draw here with a finger, pen or mouse"></svg>
   <div class="pen-key">Your pen</div>
 </div>
 <div id="number-line" hidden>
   <p id="jump-task"></p>
   <svg viewBox="0 0 500 156" role="img" aria-label="Jump to ten on a number line"></svg>
   <div id="landings"></div><p id="jump-feedback" role="status"></p>
 </div>
</div>`;

export function studio(
  root: HTMLElement,
  act: (a: Move) => void,
  observe: (e: Observation) => void,
  display: (view: ReturnType<typeof surface>, manual: boolean) => void,
) {
  const get = (id: string) => root.querySelector<HTMLElement>("#" + id)!;
  const btn = (id: string) => get(id) as HTMLButtonElement;
  const ink = learnerPen(root.querySelector<SVGSVGElement>("#my-ink")!, observe);
  const drawing = root.querySelector<SVGSVGElement>("#maya-ink")!;
  const places = root.querySelector<HTMLElement>(".places")!;
  const line = root.querySelector<SVGSVGElement>("#number-line svg")!;
  let style: Style = "pen",
    state: Lesson;
  let action: Visual = "none";
  let landing: number | undefined;
  let mode: "objects" | "pen" | "jumps" = "pen";
  let pin: ReturnType<typeof surface> | undefined;
  const group = new Set<number>();
  function showJumps() {
    const { start, first, second, finish } = bridge(state);
    const sign = state.add ? "+" : "−";
    get("jump-task").textContent =
      (state.add ? "Ones" : "After trading a ten") + " · " + start + " " + sign + " " + (state.right % 10) + " = ?";
    trace(line, numberLine(state, landing));
    const feedback = get("jump-feedback");
    const choices = get("landings");
    choices.replaceChildren();
    feedback.textContent =
      "First jump " + Math.abs(first) + " to ten. Where does another " + Math.abs(second) + " land?";
    const value = landing;
    const options = [finish - 1, finish, finish + 1];
    if (state.round % 3 === 1) options.push(options.shift()!);
    if (state.round % 3 === 2) options.unshift(options.pop()!);
    for (const n of options) {
      const b = document.createElement("button");
      b.textContent = String(n);
      b.setAttribute("aria-pressed", String(n === value));
      b.onclick = () => {
        if (state.solved) return;
        landing = n;
        observe({ kind: "jump", value: n });
        for (const child of choices.children) child.setAttribute("aria-pressed", String(child === b));
        trace(line, numberLine(state, n));
        feedback.textContent =
          n === finish
            ? "You landed on " + finish + ". Now think about the tens."
            : "Start at 10 and go " + (state.add ? "right " : "left ") + Math.abs(second) + " more.";
      };
      choices.append(b);
    }
    if (value === finish) feedback.textContent = "You landed on " + finish + ". Now think about the tens.";
  }
  function point(place: string) {
    get("equation").dataset.point = place;
    for (const id of ["tens", "ones"]) get(id).classList.toggle("pointed", place === id);
  }
  function repaint(manual = false) {
    const picture = action === "none" && state.focus === "trade" ? "exchange" : action;
    const previous = mode;
    mode = pin ?? surface(style, state, picture);
    if (style === "adaptive" && !pin && action === "none" && state.focus === "trade") mode = "objects";
    if (mode !== previous || manual) display(mode, manual);
    const blocks = mode === "objects";
    places.hidden = !blocks;
    get("studio").hidden = style === "objects";
    get("sheet").hidden = mode !== "pen";
    get("ink-tools").hidden = mode !== "pen";
    get("number-line").hidden = mode !== "jumps";
    get("object-view").hidden = style !== "adaptive";
    for (const [id, v] of [
      ["paper", "pen"],
      ["object", "objects"],
      ["jump", "jumps"],
    ])
      get(id + "-view").setAttribute("aria-pressed", String(mode === v));
    if (mode === "pen") {
      trace(drawing, mathSketch(state, picture));
      drawing.setAttribute(
        "aria-label",
        picture === "exchange"
          ? "One ten equals ten ones"
          : picture === "none" && !state.add && !state.traded && state.focus === "none"
            ? counts(state).tens + " tens and " + counts(state).ones + " ones"
            : picture === "none" && state.focus === "example"
              ? "Smaller example"
              : picture === "clear"
                ? "Maya’s pen is clear"
                : picture === "equation" || state.focus === "tens"
                  ? "Maya’s column equation"
                  : "Maya drew " + counts(state).ones + " ones, " + state.ones.length + " crossed out.",
      );
    }
    if (mode === "jumps") showJumps();
    get("instruction").textContent = blocks
      ? state.add
        ? state.traded
          ? "Green is the new ten."
          : "Tap or sweep across ten ones to bundle them."
        : state.traded
          ? "Tap or sweep to cross out blocks. Tap again to restore."
          : "Drag a ten into Ones to trade it. Tap a block to cross it out."
      : mode === "jumps"
        ? "Follow the first jump. Choose where to land."
        : "Maya draws in blue. Write or circle in the space below.";
    get("reset-board").textContent = blocks ? "Reset blocks" : "Reset work";
    get("trade").classList.toggle("pointed", picture === "exchange");
    if (blocks && state.add && !state.traded) {
      for (const t of places.querySelectorAll<HTMLElement>("#ones [data-tile]"))
        t.setAttribute("aria-pressed", String(group.has(Number(t.dataset.tile!.slice(4)))));
      if (group.size) get("ones").querySelector("span")!.textContent = group.size + " of 10 selected";
    }
  }
  function choose(next: typeof mode) {
    pin = next;
    if (next !== mode) action = next === "pen" ? "none" : next === "objects" ? "objects" : "jumps";
    repaint(true);
  }
  btn("paper-view").onclick = () => choose("pen");
  btn("object-view").onclick = () => choose("objects");
  btn("jump-view").onclick = () => choose("jumps");
  function mark(place: "ones" | "tens", index: number) {
    if (state.solved) return;
    if (!state.add) {
      act({ kind: "tile", place, index });
      return;
    }
    if (place !== "ones" || state.traded) return;
    if (!group.delete(index)) group.add(index);
    if (group.size === 10) {
      group.clear();
      act({ kind: "trade" });
      return;
    }
    observe({ kind: "group", value: group.size });
    repaint();
    if (!group.size) get("ones").querySelector("span")!.textContent = String(counts(state).ones);
  }
  let sweeping = false;
  let moving: { tile: HTMLElement; x: number; y: number; revision: number } | undefined;
  function endDrag() {
    moving?.tile.getAnimations().forEach((a) => a.cancel());
    moving = undefined;
    get("ones").classList.remove("target");
  }
  const seen = new Set<string>();
  function sweep(x: number, y: number) {
    const tile = document.elementFromPoint(x, y)?.closest<HTMLButtonElement>("button[data-tile]");
    if (!tile || tile.disabled || !places.contains(tile) || seen.has(tile.dataset.tile!)) return;
    seen.add(tile.dataset.tile!);
    tile.click();
  }
  places.onpointerdown = (e) => {
    const tile = (e.target as Element).closest<HTMLButtonElement>("button[data-tile]");
    if (e.button !== 0 || !tile || tile.disabled || sweeping) return;
    seen.clear();
    sweeping = true;
    places.setPointerCapture(e.pointerId);
    if (
      !state.traded &&
      !state.add &&
      tile.dataset.tile?.startsWith("tens") &&
      tile.getAttribute("aria-pressed") === "false"
    ) {
      moving = { tile, x: e.clientX, y: e.clientY, revision: state.revision };
      return;
    }
    sweep(e.clientX, e.clientY);
  };
  const overOnes = (e: PointerEvent) => {
    const box = get("ones").getBoundingClientRect();
    return e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
  };
  places.onpointerup = (e) => {
    if (!moving || !places.hasPointerCapture(e.pointerId)) return;
    const { revision, tile, x, y } = moving;
    endDrag();
    if (revision !== state.revision) return;
    if (overOnes(e)) act({ kind: "trade" });
    else if (Math.hypot(e.clientX - x, e.clientY - y) < 10) tile.click();
  };
  places.onpointermove = (e) => {
    if (!sweeping || !places.hasPointerCapture(e.pointerId)) return;
    if (!moving) return sweep(e.clientX, e.clientY);
    const { tile, x, y } = moving;
    tile.getAnimations().forEach((a) => a.cancel());
    tile.animate([{ transform: "translate(" + (e.clientX - x) + "px," + (e.clientY - y) + "px)", zIndex: "2" }], {
      fill: "both",
      duration: 0,
    });
    get("ones").classList.toggle("target", overOnes(e));
  };
  places.onpointercancel = places.onlostpointercapture = () => {
    endDrag();
    sweeping = false;
    seen.clear();
  };
  places.addEventListener(
    "click",
    (e) => {
      if (e.detail > 0) e.stopPropagation();
    },
    true,
  );
  return {
    get mode() {
      return mode;
    },
    mark,
    reset() {
      ink.clear();
      group.clear();
      pin = undefined;
      landing = undefined;
      action = "none";
    },
    update(next: Lesson, styleChoice: Style) {
      const changed = !state || state.problem !== next.problem || state.round !== next.round;
      if (changed) this.reset();
      if (changed || next.traded !== state.traded) {
        endDrag();
        group.clear();
        sweeping = false;
      }
      if (changed || style !== styleChoice || next.focus !== state.focus || next.attemptCount !== state.attemptCount)
        pin = undefined;
      if (next.focus === "none" && next.ones.length + next.tens.length && styleChoice === "adaptive") pin = "objects";
      if (!changed && next.traded !== state.traded && mode === "objects" && styleChoice === "adaptive") pin = "objects";
      if (!changed && ink.drawing && styleChoice !== "objects") pin = "pen";
      action = "none";
      style = styleChoice;
      state = next;
      point(state.quiet ? "" : state.focus === "remove" || state.focus === "remaining" ? "ones" : state.focus);
      repaint();
    },
    display(next: Visual) {
      if (!toolsFor(style, state).includes(next) || next === "none" || ink.drawing || sweeping) return false;
      if (next === "ones" || next === "tens") {
        point(next);
        return true;
      }
      if (group.size && next !== "objects") return false;
      if (next === "clear") point("");
      if (next === action && next !== "clear") return false;
      pin = undefined;
      action = next;
      repaint();
      return true;
    },
  };
}
