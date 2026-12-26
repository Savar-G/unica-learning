import { approaches, emptyProfile, readProfile, record, recommend, summary } from "./memory";
import { equation, type Lesson } from "./lesson";

export function profiles(root: HTMLElement, reset: (question?: Lesson) => void) {
  root.hidden = false;
  const select = (id: string) => root.querySelector<HTMLSelectElement>("#" + id)!;
  const slot = select("profile"),
    preference = select("preference"),
    helped = select("helped");
  const freshButton = root.querySelector<HTMLButtonElement>("#fresh")!;
  const status = root.querySelector<HTMLElement>("[role=status]")!;
  const inspect = root.querySelector<HTMLElement>("output")!;
  const key = () => "maya.lab.practice.1." + slot.value;
  let profile = emptyProfile(),
    question: Lesson,
    fresh = false,
    assisted = false,
    live = false;
  for (const control of [preference, helped]) {
    for (const a of approaches) control.add(new Option(a === "unspecified" ? "No selection" : a, a));
  }
  function render() {
    const guest = !slot.value;
    preference.disabled = helped.disabled = guest;
    root.querySelector<HTMLButtonElement>("#forget")!.disabled = guest;
    preference.value = profile.preference;
    helped.value = profile.helped[Number(question.add)];
    const next = recommend(profile, question);
    freshButton.disabled = guest || !next;
    freshButton.textContent = guest
      ? "Choose a profile for fresh practice"
      : next
        ? "Try " + equation(next)
        : "No unused checks left";
    const prior = summary(profile, question.add);
    inspect.textContent = guest
      ? "Nothing saved for guests."
      : (question.add ? "Bundling" : "Trading") +
        " · " +
        prior.independent +
        " independent · " +
        prior.supported +
        " with help · " +
        prior.checked +
        " checked only. " +
        "Reported helpful for subtraction / addition — " +
        profile.helped.join(" / ") +
        ". " +
        Object.entries(profile.results)
          .map(([q, r]) => q + " (" + r + ")")
          .join(" · ");
  }
  function save() {
    if (!slot.value) return;
    try {
      localStorage.setItem(key(), JSON.stringify(profile));
      status.textContent = "";
    } catch {
      status.textContent = "Couldn’t save. Changes are only available in this tab.";
    }
    render();
  }
  function load() {
    status.textContent = "";
    profile = emptyProfile();
    if (slot.value)
      try {
        profile = readProfile(localStorage.getItem(key()));
      } catch {
        slot.value = "";
        status.textContent = "Couldn’t read this profile. Continuing as a guest.";
      }
    reset();
  }
  slot.value = "";
  slot.onchange = load;
  window.addEventListener("storage", (event) => {
    if (!slot.value || (event.key !== key() && event.key !== null)) return;
    slot.value = "";
    profile = emptyProfile();
    if (event.newValue === null && !root.inert) slot.dispatchEvent(new Event("change"));
    status.textContent = "Practice changed in another tab. Saving is paused. Choose a profile to reload.";
    render();
  });
  root.querySelector<HTMLButtonElement>("#restart")!.onclick = () => reset();
  preference.onchange = () => {
    profile.preference = approaches[preference.selectedIndex];
    save();
  };
  helped.onchange = () => {
    profile.helped[Number(question.add)] = approaches[helped.selectedIndex];
    save();
  };
  freshButton.onclick = () => {
    const next = recommend(profile, question);
    if (next) reset(next);
  };
  root.querySelector<HTMLButtonElement>("#forget")!.onclick = () => {
    try {
      localStorage.removeItem(key());
    } catch {
      status.textContent = "Couldn’t erase saved practice. Check browser storage.";
      return;
    }
    profile = emptyProfile();
    slot.value = "";
    reset();
    status.textContent = "Cleared this profile. You’re in guest mode.";
  };
  return {
    start(active: boolean) {
      root.inert = active;
      if (active) root.removeAttribute("open");
    },
    prior: () => (slot.value ? summary(profile, question.add) : undefined),
    update(s: Lesson, newQuestion: boolean, isLive: boolean, jumps: boolean) {
      question = s;
      if (newQuestion) {
        fresh = !profile.results[equation(s)];
        assisted = false;
        live = false;
      }
      live ||= isLive;
      assisted ||= jumps;
      if (slot.value) {
        record(profile, s, fresh, assisted, live);
        save();
      } else render();
    },
  };
}
