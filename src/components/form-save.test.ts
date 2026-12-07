// @vitest-environment happy-dom
import fc from "fast-check";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useFormSave, type FormSave } from "./form-save";

// useFormSave (UNI-346) is the one pattern for form state during and after a save, for Add child and the region form.
// The snapshot token changes with every server render, including refreshes that return the same region.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
interface Page { region: string }
let root: Root;
let host: HTMLElement;
let form: FormSave<Page>;
const samePage = (a: Page, b: Page) => a.region === b.region;
function Harness({ stored, show }: { stored: { snapshot: string; value: Page }; show: (form: FormSave<Page>) => void }) {
  show(useFormSave(stored, samePage));
  return null;
}
const load = (region: string, snapshot = crypto.randomUUID()) => act(async () => root.render(createElement(Harness, { stored: { snapshot, value: { region } }, show: (next) => { form = next; } })));
let answers: Array<(saved: Page | null) => void> = [];
let requests = 0;
const press = () => act(async () => {
  void form.run(form.value, () => {
    requests++;
    return new Promise((resolve) => { answers.push(resolve); });
  });
});
const answer = (saved: string | null) => act(async () => answers.shift()!(saved === null ? null : { region: saved }));
const edit = (region: string) => act(async () => form.edit({ region }));

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
  answers = [];
  requests = 0;
});
afterEach(async () => {
  for (const resolve of answers) await act(async () => resolve(null));
  await act(async () => root.unmount());
});

const value = fc.constantFrom("BC", "ON", "WA", "QC");
const step = fc.oneof(
  fc.record({ kind: fc.constant("edit" as const), value }),
  fc.record({ kind: fc.constant("page" as const), value }),
  fc.record({ kind: fc.constant("rerender" as const) }),
  fc.record({ kind: fc.constant("press" as const) }),
  fc.record({ kind: fc.constant("answer" as const), saved: fc.option(value, { nil: null }) }),
  fc.record({ kind: fc.constant("cancel" as const) }),
);

describe("useFormSave", () => {
  it("shows Saved. only between a successful reply and the next edit, Cancel, Save or page data that differs", async () => {
    await fc.assert(fc.asyncProperty(value, fc.array(step, { maxLength: 24 }), async (start, steps) => {
      for (const resolve of answers) await act(async () => resolve(null));
      await act(async () => root.unmount());
      root = createRoot(host);
      answers = [];
      requests = 0;
      let snapshot = crypto.randomUUID();
      await load(start, snapshot);
      // The model. `held`: page data that arrived while the save was out, taken in after the reply.
      let base = start, page = start;
      let draft: string | null = null;
      let held = false;
      let flight: string | null = null;
      // Set by a successful reply only; the events listed in the test name clear it.
      let savedSinceReply = false;
      let lastReply: string | null = null;
      const takeIn = () => {
        held = false;
        if (page !== base) {
          base = page;
          savedSinceReply = false;
        }
      };
      for (const s of steps) {
        if (s.kind === "edit") {
          await edit(s.value);
          if (flight === null) {
            draft = s.value;
            savedSinceReply = false;
          }
        } else if (s.kind === "page") {
          page = s.value;
          snapshot = crypto.randomUUID();
          await load(page, snapshot);
          if (flight === null) takeIn();
          else held = true;
        } else if (s.kind === "rerender") {
          await load(page, snapshot);
        } else if (s.kind === "press") {
          const before = requests;
          const shown = form.value.region;
          await press();
          if (flight === null) {
            // Save always sends, also a value equal to the page's data.
            expect(requests).toBe(before + 1);
            flight = shown;
            savedSinceReply = false;
          } else expect(requests).toBe(before);
        } else if (s.kind === "answer" && flight !== null) {
          flight = null;
          await answer(s.saved);
          if (s.saved !== null) {
            draft = null;
            base = lastReply = s.saved;
            savedSinceReply = true;
          }
          if (held) takeIn();
        } else if (s.kind === "cancel") {
          await act(async () => form.reset());
          if (flight === null) {
            draft = null;
            held = false;
            base = page;
            savedSinceReply = false;
          }
        }
        expect(answers.length).toBe(flight === null ? 0 : 1);
        expect(form.busy).toBe(flight !== null);
        expect(form.value.region).toBe(flight ?? draft ?? base);
        expect(form.saved).toBe(savedSinceReply);
        // "Saved." always sits next to the value the server last said it saved.
        if (form.saved) expect(form.value.region).toBe(lastReply);
      }
    }), { numRuns: 200 });
  });

  it("does not say Saved. after another tab's region and the parent picking the saved region again, and Save sends", async () => {
    await load("BC");
    await edit("ON");
    await press();
    await answer("ON");
    expect(form.saved).toBe(true);
    // Another tab stores QC, and the page shows it.
    await load("QC");
    expect(form.value.region).toBe("QC");
    expect(form.saved).toBe(false);
    await edit("ON");
    expect(form.saved).toBe(false);
    await press();
    expect(requests).toBe(2);
  });

  it("shows the original region when the refresh after a save brings it back (another tab wrote after us)", async () => {
    await load("BC");
    await edit("ON");
    await press();
    await answer("ON");
    expect(form.saved).toBe(true);
    await load("BC");
    expect(form.value.region).toBe("BC");
    expect(form.saved).toBe(false);
  });

  it("keeps Saved. when the refresh after a save brings the saved region", async () => {
    await load("BC");
    await edit("ON");
    await press();
    await answer("ON");
    await load("ON");
    expect(form.value.region).toBe("ON");
    expect(form.saved).toBe(true);
  });
});
