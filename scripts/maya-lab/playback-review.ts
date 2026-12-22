import { distribution, type Match, type Interruption } from "./timing";

export function playbackReview(root: HTMLElement, matches: Match[], interruptions: Interruption[]) {
  root.replaceChildren();
  if (!matches.length) return;
  const label = document.createElement("p");
  label.textContent =
    "Review by ear. Pick the first useful phrase after each routine turn. Exclude thinking pauses and nonroutine turns. Mark intentional interruptions separately.";
  const totals = document.createElement("output");
  root.append(label, totals);
  function select(title: string, options: [string, string][]) {
    const row = document.createElement("label");
    row.textContent = title;
    const menu = document.createElement("select");
    menu.add(new Option("Unreviewed", ""));
    for (const [key, text] of options) menu.add(new Option(text, key));
    row.append(menu);
    root.append(row);
    menu.onchange = update;
    return menu;
  }
  const gaps = matches.map(({ end, choices }) =>
    select("Mic ended at " + (end / 1000).toFixed(2) + " s", [
      ...choices.map((ms, i): [string, string] => [String(ms), "Phrase " + (i + 1) + " · " + ms + " ms"]),
      ["miss", "No useful reply"],
      ["ignore", "Exclude"],
    ]),
  );
  const stops = interruptions.map(({ start, stopMs, cut }) =>
    select("Overlap at " + (start / 1000).toFixed(2) + " s · " + (cut ? "cut" : "ended") + " after " + stopMs + " ms", [
      [String(stopMs), "Intentional"],
      ["false", "False interruption"],
      ["ignore", "Noise / exclude"],
    ]),
  );
  function stats(inputs: HTMLSelectElement[]) {
    const values = inputs
      .map((s) => s.value)
      .filter((v) => v !== "" && Number.isFinite(Number(v)))
      .map(Number);
    const d = distribution(values);
    return d ? d.count + " reviewed · median " + d.median + " ms · p95 " + d.p95 + " ms" : "no timed samples";
  }
  function update() {
    const missing = gaps.filter((s) => s.value === "miss").length;
    const unreviewed = [...gaps, ...stops].filter((s) => !s.value).length;
    totals.textContent =
      "Useful response · " +
      stats(gaps) +
      " · " +
      missing +
      " missing. Intentional stop · " +
      stats(stops) +
      " · " +
      stops.filter((s) => s.value === "false").length +
      " false. " +
      unreviewed +
      " unreviewed.";
  }
  update();
}
