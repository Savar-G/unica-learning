import { studio, paper } from "./studio";
import { styles, type Style, type Visual } from "./visuals";
import { counts, cue, equation, nextQuestion, type Lesson, type Move, type Place } from "./lesson";
import { LessonRoom } from "./lesson-room";
import type { Problem } from "./shared";

export function setupBoard(
  root: HTMLElement,
  problem: HTMLSelectElement,
  progress: (s: Lesson, newQuestion: boolean, connected: boolean, jumps: boolean) => void,
  send: (event: Parameters<LessonRoom["receive"]>[0]) => boolean,
) {
  root.innerHTML = `
    <div class="row"><span id="round"></span><button id="quiet" type="button">Give me time</button></div>
    <div class="math"><h2 id="equation"></h2><span id="progress"></span></div>
    <p id="instruction"></p>
    ${paper}
    <div class="places">
      <div id="tens"><div class="row"><strong>Tens</strong><span></span></div><div class="tiles"></div></div>
      <div id="ones"><div class="row"><strong>Ones</strong><span></span></div><div class="tiles"></div></div>
    </div>
    <div class="board-actions">
      <button id="trade"></button><button id="reset-board">Reset blocks</button>
    </div>
    <div id="guidance" role="status" aria-live="polite"></div>
    <form id="answer-form">
      <label id="answer-label" for="answer"></label>
      <input id="answer" type="text" inputmode="numeric" autocomplete="off" pattern="[0-9]{1,2}" maxlength="2" required>
      <button type="submit" id="check">Check</button>
    </form>
    <p id="example-result" role="status" hidden></p>
    <div class="board-actions help">
      <button id="hint">Get a hint</button><button id="example">Simpler example</button>
      <button id="next" hidden>Try one on your own</button>
    </div>`;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>("#" + id)!;
  const answer = get<HTMLInputElement>("answer");
  let local: LessonRoom;
  let state: Lesson;
  let connected = false;
  let working = false;
  let style: Style = "adaptive";
  let rendering = false;
  const work = studio(
    root,
    act,
    (event) => dispatch({ kind: "observe", revision: state.revision, event }),
    (mode, manual) => {
      if (!rendering && mode === "jumps") progress(state, false, connected, true);
      if (connected) send({ kind: "display", revision: state.revision, mode, manual });
    },
  );
  const pending: { action: Move; round: number }[] = [];
  function sendNext() {
    while (pending.length && pending[0].round !== state.round) pending.shift();
    if (pending.length) send({ kind: "move", revision: state.revision, action: pending[0].action });
  }
  const format = document.querySelector<HTMLElement>("#formats")!;
  format.hidden = false;
  const titles = {
    pen: "Two pens, one page. Maya can sketch in blue while you draw in black.",
    objects: "Explore tens and ones together. Tap or sweep across the blocks.",
    adaptive: "Maya can switch between sketches, blocks and jumps as you work.",
  };
  function select(next: Style) {
    style = next;
    for (const v of styles) document.getElementById("style-" + v)!.setAttribute("aria-pressed", String(v === style));
    document.getElementById("subtitle")!.textContent = titles[style];
    render(state);
  }
  for (const v of styles)
    document.getElementById("style-" + v)!.onclick = () => {
      if (!connected) select(v);
    };

  function render(next: Lesson, fresh = false) {
    const changed = fresh || !state || state.round !== next.round || state.problem !== next.problem;
    const checked = changed || state.attemptCount !== next.attemptCount;
    const focus = document.activeElement;
    root.classList.toggle("add", next.add);
    root.querySelector(".places")!.classList.toggle("trade-in", next.traded && !state?.traded);
    state = next;
    if (changed) answer.value = "";
    if (checked && !changed && !state.solved) answer.select();
    get("round").textContent = state.round ? "Independent practice · " + state.round : "Guided practice";
    get("progress").textContent = state.solved
      ? "Solved"
      : state.quiet
        ? "Thinking time"
        : state.attemptCount
          ? "Attempts · " + state.attemptCount
          : "";
    const digits = (n: number) =>
      '<span class="digit ten">' + Math.floor(n / 10) + '</span><span class="digit one">' + (n % 10) + "</span>";
    get("equation").innerHTML =
      digits(state.left) +
      (state.add ? " + " : " − ") +
      '<span class="operand">' +
      digits(state.right) +
      "</span> = " +
      (state.solved ? state.attempts.at(-1) : "?");
    get("equation").setAttribute("aria-label", equation(state) + " = " + (state.solved ? state.attempts.at(-1) : "?"));
    get("quiet").textContent = state.quiet ? "Resume help" : "Give me time";
    get("quiet").setAttribute("aria-pressed", String(state.quiet));
    get("quiet").hidden = state.solved;
    get("instruction").hidden = state.solved;
    for (const place of ["tens", "ones"] as const) drawPlace(place);
    rendering = true;
    work.update(state, style);
    rendering = false;
    progress(state, changed, connected, work.mode === "jumps");
    if (focus instanceof HTMLElement && focus.dataset.tile)
      root.querySelector<HTMLElement>('[data-tile="' + focus.dataset.tile + '"]')?.focus({ preventScroll: true });
    get("trade").textContent = state.traded ? "Undo trade" : state.add ? "Bundle 10 ones" : "Trade a ten";
    get("trade").classList.toggle("highlight", state.focus === "trade");
    get("answer-label").textContent = equation(state) + " =";
    get("example-result").hidden = true;
    get("answer-form").hidden = state.solved;
    for (const id of ["trade", "reset-board", "hint", "example"]) get(id).hidden = state.solved;
    const practice = nextQuestion(state);
    const spoken = state.spoken;
    get("next").hidden = spoken === undefined && (!state.solved || !practice);
    get("next").textContent =
      spoken !== undefined
        ? "Confirm " + spoken + (practice ? " and try " + practice : "")
        : practice
          ? "Try " + practice
          : "";
    const guidance = get("guidance");
    guidance.replaceChildren();
    guidance.className = state.solved ? "success" : state.focus === "none" && !state.message ? "plain" : "";
    if (state.solved) {
      guidance.textContent =
        (state.round && state.attemptCount === 1 ? "Correct on the first try. " : "Correct. ") +
        (practice ? "Ready to try one on your own?" : "You finished this set.");
      if (checked) (get("next").hidden ? problem : get("next")).focus({ preventScroll: true });
      return;
    }
    if (spoken !== undefined) {
      guidance.textContent = "Heard " + spoken + ". Confirm it below or enter a different answer.";
      return;
    }
    if (state.focus === "trade" || state.focus === "example") {
      const sketch = document.createElement("div");
      sketch.className = "sketch";
      sketch.setAttribute("aria-hidden", "true");
      const rod = '<i class="rod"></i>';
      const dots = '<i class="unit"></i>'.repeat(10);
      sketch.innerHTML = state.add ? dots + "<span>→</span>" + rod : rod + "<span>→</span>" + dots;
      guidance.append(sketch);
    }
    const help = cue(state);
    const message = [state.message, help].filter(Boolean).join(" · ");
    guidance.append(
      message ||
        (state.quiet
          ? "Take your time. Automatic hints are paused."
          : state.traded
            ? "The trade kept the same total."
            : state.round
              ? "Try this one independently. Ask for help whenever you need it."
              : "You can also work it out in your head."),
    );
  }
  function drawPlace(place: Place) {
    const col = get(place);
    const count = counts(state)[place];
    const removed = state[place];
    col.classList.toggle(
      "highlight",
      state.focus === place || (place === "ones" && (state.focus === "remove" || state.focus === "remaining")),
    );
    col.querySelector("span")!.textContent = removed.length ? removed.length + " crossed out" : count.toString();
    const tiles = col.querySelector(".tiles")!;
    tiles.replaceChildren();
    for (let i = 0; i < count; i++) {
      const tile = document.createElement(state.add && (place === "tens" || state.traded) ? "span" : "button");
      tile.className = "tile";
      tile.dataset.tile = place + i;
      const first = place === "tens" ? Math.floor(state.left / 10) : state.left % 10;
      if (state.add && !state.traded && i >= first) tile.classList.add("second");
      if (state.traded && (state.add ? place === "tens" && i === count - 1 : place === "ones" && i >= first))
        tile.classList.add("exchanged");
      tile.innerHTML = place === "tens" ? '<i class="rod"></i>' : '<i class="unit"></i>';
      if (tile instanceof HTMLButtonElement) {
        tile.disabled = state.solved;
        tile.setAttribute("aria-pressed", String(removed.includes(i)));
        tile.setAttribute("aria-label", (place === "tens" ? "Ten " : "One ") + (i + 1));
        tile.onclick = () => work.mark(place, i);
      }
      tiles.append(tile);
    }
  }
  function reset(initial?: Lesson) {
    working = false;
    work.reset();
    local = new LessonRoom(problem.value as Problem, render);
    if (initial) local.state = { ...initial };
    answer.value = "";
    render(local.state, true);
  }
  function dispatch(event: Parameters<LessonRoom["receive"]>[0]) {
    if (connected) send(event);
    else local.receive(event);
  }
  function act(action: Move) {
    working = true;
    if (connected) {
      pending.push({ action, round: state.round });
      if (pending.length === 1) sendNext();
    } else dispatch({ kind: "move", revision: state.revision, action });
  }
  get("trade").onclick = () => act({ kind: state.traded ? "undo" : "trade" });
  get("reset-board").onclick = () => {
    answer.value = "";
    work.reset();
    act({ kind: "reset" });
  };
  for (const kind of ["hint", "example", "quiet"] as const) get(kind).onclick = () => act({ kind });
  get("next").onclick = () =>
    act(
      state.spoken !== undefined && !nextQuestion(state) ? { kind: "answer", value: state.spoken } : { kind: "next" },
    );
  get("answer-form").onsubmit = (e) => {
    e.preventDefault();
    if (!/^[0-9]{1,2}$/.test(answer.value)) return;
    const value = Number(answer.value);
    if (state.focus === "example" && value === (state.add ? 13 : 7)) {
      const note = get("example-result");
      note.hidden = false;
      note.textContent = "That’s right for the smaller example. Now try " + equation(state) + ".";
      answer.select();
      dispatch({ kind: "activity" });
      return;
    }
    act({ kind: "answer", value });
  };
  answer.oninput = () => {
    get("example-result").hidden = true;
    dispatch({ kind: "activity" });
  };
  const held = new Set<number>();
  root.onpointerdown = (event) => {
    dispatch({ kind: "activity" });
    if (
      get("my-ink").hasPointerCapture(event.pointerId) ||
      root.querySelector(".places")!.hasPointerCapture(event.pointerId)
    ) {
      held.add(event.pointerId);
      if (held.size === 1) dispatch({ kind: "gesture", active: true });
    }
  };
  function release(event: PointerEvent) {
    if (held.delete(event.pointerId) && !held.size) dispatch({ kind: "gesture", active: false });
  }
  root.addEventListener("lostpointercapture", release);
  root.addEventListener("pointerup", release);
  root.addEventListener("pointercancel", release);
  window.setInterval(() => {
    if (!connected && working && !document.hidden) local.tick();
  }, 250);
  function availability(enabled: boolean) {
    dispatch({ kind: "availability", enabled: enabled && !document.hidden });
  }
  reset();
  select(style);
  return {
    get style() {
      return style;
    },
    ack() {
      pending.shift();
      sendNext();
    },
    visual(text: string) {
      const { revision, action } = JSON.parse(text) as { revision: number; action: Visual };
      if (!pending.length && revision === state.revision && work.display(action)) return action;
    },
    reset,
    availability,
    start() {
      held.clear();
      connected = true;
      for (const b of format.querySelectorAll("button")) b.disabled = true;
      root.inert = true;
      working = false;
    },
    progress() {
      return state;
    },
    ready(text: string) {
      render(JSON.parse(text));
      root.inert = false;
      availability(true);
      send({ kind: "display", revision: state.revision, mode: work.mode, manual: false });
    },
    receive(text: string) {
      render(JSON.parse(text));
    },
    stop() {
      connected = false;
      pending.length = 0;
      for (const b of format.querySelectorAll("button")) b.disabled = false;
      root.inert = false;
      local = new LessonRoom(state.problem, render);
      local.state = state;
      working = false;
    },
  };
}
