import { counts, cue, equation, nextQuestion, type Lesson, type Move, type Place } from "./lesson";
import { LessonRoom } from "./lesson-room";
import type { Problem } from "./shared";

export function setupBoard(
  root: HTMLElement,
  problem: HTMLSelectElement,
  send: (event: Parameters<LessonRoom["receive"]>[0]) => boolean,
) {
  root.innerHTML = `
    <div class="row"><span id="round"></span><button id="quiet" type="button">Give me time</button></div>
    <div class="math"><h2 id="equation"></h2><span id="progress"></span></div>
    <p id="instruction"></p>
    <div class="places">
      <div id="tens"><div class="row"><strong>Tens</strong><span></span></div><div class="tiles"></div></div>
      <div id="ones"><div class="row"><strong>Ones</strong><span></span></div><div class="tiles"></div></div>
    </div>
    <div class="board-actions">
      <button id="trade"></button><button id="reset-board">Reset blocks</button>
    </div>
    <div id="guidance" role="status" aria-live="polite"></div>
    <form id="answer-form">
      <label for="answer">Your answer</label>
      <input id="answer" type="text" inputmode="numeric" autocomplete="off" pattern="[0-9]{1,2}" maxlength="2" required>
      <button type="submit" id="check">Check</button>
    </form>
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
  function render(next: Lesson) {
    const changed = !state || state.round !== next.round || state.problem !== next.problem;
    const checked = changed || state.attempts.length !== next.attempts.length;
    const focus = document.activeElement;
    root.classList.toggle("add", next.add);
    root.querySelector(".places")!.classList.toggle("trade-in", next.traded && !state.traded);
    state = next;
    if (changed) answer.value = "";
    if (checked && !changed && !state.solved) answer.select();
    get("round").textContent = state.round ? "Independent practice · " + state.round : "Guided practice";
    get("progress").textContent = state.solved
      ? "Solved"
      : state.quiet
        ? "Thinking time"
        : state.attempts.length
          ? "Attempts · " + state.attempts.length
          : "";
    get("equation").textContent = equation(state) + " = " + (state.solved ? state.attempts.at(-1) : "?");
    get("quiet").textContent = state.quiet ? "Resume help" : "Give me time";
    get("quiet").setAttribute("aria-pressed", String(state.quiet));
    get("quiet").hidden = state.solved;
    get("instruction").hidden = state.solved;
    get("instruction").textContent = state.add
      ? "Orange and blue show the two numbers. Make a ten from loose ones."
      : "Tap a block to cross it out. Tap again to put it back.";
    for (const place of ["tens", "ones"] as const) drawPlace(place);
    if (focus instanceof HTMLElement && focus.dataset.tile)
      root.querySelector<HTMLElement>('[data-tile="' + focus.dataset.tile + '"]')?.focus({ preventScroll: true });
    get("trade").textContent = state.traded ? "Undo trade" : state.add ? "Bundle 10 ones" : "Trade a ten";
    get("trade").classList.toggle("highlight", state.focus === "trade");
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
        (state.round && !state.hints && state.attempts.length === 1
          ? "First try without a board hint. "
          : "Correct. ") + (practice ? "Ready to try one on your own?" : "You finished this set.");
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
            ? "The total stayed the same. Check both columns."
            : state.round
              ? "Try this one independently. Ask for help whenever you need it."
              : "You can use the blocks or work it out in your head."),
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
      const tile = document.createElement(state.add ? "span" : "button");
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
        tile.onclick = () => act({ kind: "tile", place, index: i });
      }
      tiles.append(tile);
    }
  }
  function reset() {
    working = false;
    local = new LessonRoom(problem.value as Problem, render);
    state = local.state;
    answer.value = "";
    render(state);
  }
  function dispatch(event: Parameters<LessonRoom["receive"]>[0]) {
    if (connected) send(event);
    else local.receive(event);
  }
  function act(action: Move) {
    working = true;
    dispatch({ kind: "move", revision: state.revision, action });
  }
  get("trade").onclick = () => act({ kind: state.traded ? "undo" : "trade" });
  get("reset-board").onclick = () => {
    answer.value = "";
    act({ kind: "reset" });
  };
  for (const kind of ["hint", "example", "quiet"] as const) get(kind).onclick = () => act({ kind });
  get("next").onclick = () =>
    act(
      state.spoken !== undefined && !nextQuestion(state) ? { kind: "answer", value: state.spoken } : { kind: "next" },
    );
  get("answer-form").onsubmit = (e) => {
    e.preventDefault();
    if (/^[0-9]{1,2}$/.test(answer.value)) act({ kind: "answer", value: Number(answer.value) });
  };
  answer.oninput = () => dispatch({ kind: "activity" });
  root.onpointerdown = () => dispatch({ kind: "activity" });
  window.setInterval(() => {
    if (!connected && working && !document.hidden) local.tick();
  }, 250);
  function availability(enabled: boolean) {
    dispatch({ kind: "availability", enabled: enabled && !document.hidden });
  }
  reset();
  return {
    reset,
    availability,
    start() {
      connected = true;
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
    },
    receive(text: string) {
      render(JSON.parse(text));
    },
    stop() {
      connected = false;
      root.inert = false;
      local = new LessonRoom(state.problem, render);
      local.state = state;
      working = false;
    },
  };
}
