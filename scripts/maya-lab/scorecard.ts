import { matchReplies, scenarios, summarize, type Grade, type Rated } from "./scenarios";

function reviewForm(title: string, update: () => void) {
  const card = document.createElement("div");
  const reply = document.createElement("textarea");
  reply.placeholder = "Actual Maya reply";
  reply.autocomplete = "off";
  reply.setAttribute("aria-label", title + " reply");
  const heading = document.createElement("strong");
  heading.textContent = title;
  card.append(heading, reply);
  const controls = document.createElement("div");
  controls.className = "controls";
  card.append(controls);
  function select(label: string, options = ["Yes", "No"]) {
    const row = document.createElement("label");
    row.textContent = label;
    const menu = document.createElement("select");
    menu.add(new Option("—", ""));
    for (const v of options) menu.add(new Option(v, v));
    row.append(menu);
    controls.append(row);
    menu.onchange = update;
    return menu;
  }
  const math = select("Math correct?"),
    criterion = select("Criterion met?"),
    repeat = select("Repetitive?"),
    stale = select("Stale / lost?"),
    quality = select(
      "Quality",
      Array.from({ length: 10 }, (_, i) => String(i + 1)),
    );
  const menus = [math, criterion, repeat, stale, quality];
  reply.oninput = () => {
    for (const menu of menus) menu.value = "";
    update();
  };
  function grade(): Grade | undefined {
    if (!reply.value.trim() || menus.some((m) => !m.value)) return;
    return {
      math: math.value === "Yes",
      criterion: criterion.value === "Yes",
      repeat: repeat.value === "Yes",
      stale: stale.value === "Yes",
      quality: Number(quality.value),
    };
  }
  return { card, grade };
}

export function scorecard(root: HTMLElement) {
  const take = root.querySelector<HTMLButtonElement>("#use-call")!;
  const status = root.querySelector<HTMLElement>("#import-status")!;
  let question = "";
  root.hidden = false;
  const picker = root.querySelector<HTMLSelectElement>("#scenario")!;
  const area = root.querySelector<HTMLElement>("#case")!;
  const totals = root.querySelector<HTMLElement>("#scores")!;
  const cases = new Map<number, HTMLElement>();
  const pairs = new Map<string, () => [Rated, Rated] | undefined>();
  const total = scenarios.flatMap((s) => s.turns).length;
  function update() {
    const runs: [Rated[], Rated[]] = [[], []];
    for (const get of pairs.values()) {
      const pair = get();
      if (pair) {
        runs[0].push(pair[0]);
        runs[1].push(pair[1]);
      }
    }
    totals.textContent = runs[0].length + " / " + total + " paired turns. Human ratings for this tab only.";
    if (!runs[0].length) return;
    for (const [i, run] of runs.entries()) {
      const p = document.createElement("p");
      p.textContent =
        (i ? "Candidate" : "Baseline") +
        " · " +
        Object.entries(summarize(run))
          .map(([k, v]) => k + " " + v)
          .join(" · ");
      totals.append(p);
    }
  }
  function show() {
    const i = picker.selectedIndex;
    const scenario = scenarios[i];
    if (!cases.has(i)) {
      const block = document.createElement("div");
      block.textContent = scenario.setup;
      scenario.turns.forEach((turn, j) => {
        const h = document.createElement("h3"),
          p = document.createElement("p");
        h.textContent = "Learner " + (j + 1) + " · “" + turn.line + "”";
        p.textContent = turn.criterion;
        const a = reviewForm("Baseline", update),
          b = reviewForm("Candidate", update);
        const row = document.createElement("div");
        row.className = "paired";
        row.append(a.card, b.card);
        block.append(h, p, row);
        pairs.set(i + "." + j, () => {
          const first = a.grade(),
            second = b.grade();
          if (first && second)
            return [
              { target: turn.target, grade: first },
              { target: turn.target, grade: second },
            ];
        });
      });
      cases.set(i, block);
    }
    status.textContent = "";
    area.replaceChildren(cases.get(i)!);
    update();
  }
  for (const scenario of scenarios) picker.add(new Option(scenario.name));
  picker.onchange = show;
  root.querySelector<HTMLButtonElement>("#erase-reviews")!.onclick = () => {
    cases.clear();
    pairs.clear();
    show();
  };
  take.onclick = () => {
    const scenario = scenarios[picker.selectedIndex];
    const rows = Array.from(document.querySelectorAll("#messages .you, #messages .maya"), (row) => ({
      learner: row.classList.contains("you"),
      text: row.querySelector("span")?.textContent ?? "",
    }));
    const replies = question && scenario.setup.startsWith(question) ? matchReplies(scenario, rows) : undefined;
    if (!replies) {
      status.textContent = "The question or learner lines differ. Check the transcript before comparing manually.";
      return;
    }
    const boxes = area.querySelectorAll<HTMLTextAreaElement>(".paired>div:last-child textarea");
    if (Array.from(boxes).some((box) => box.value.trim())) {
      status.textContent = "Clear existing candidate replies for this scenario before importing.";
      return;
    }
    boxes.forEach((box, j) => {
      box.value = replies[j];
      box.dispatchEvent(new Event("input"));
    });
    status.textContent =
      "Learner lines matched. Check the board actions and what you actually heard before rating. Missing speech stays blank.";
  };
  show();
  return (eligibleQuestion = "") => {
    question = eligibleQuestion;
    take.hidden = !question;
    status.textContent = "";
  };
}
