// @vitest-environment happy-dom
import fc from "fast-check";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useFormSave, type FormSave } from "./form-save";

// useFormSave (UNI-346) is the one pattern for form state during and after a save, for Add child and the region form.
// Any order of edits, page changes, presses and answers keeps its rules: one request at a time; while it is on its way
// the form shows what it sent and takes no edit; after it, the server's saved value; "Saved." only next to that value.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;
let form: FormSave<string>;
function Harness({ stored, show }: { stored: string; show: (form: FormSave<string>) => void }) {
  show(useFormSave(stored));
  return null;
}
const render = (stored: string) => act(async () => root.render(createElement(Harness, { stored, show: (next) => { form = next; } })));

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
});

const value = fc.constantFrom("BC", "ON", "WA", "QC");
const step = fc.oneof(
  fc.record({ kind: fc.constant("edit" as const), value }),
  fc.record({ kind: fc.constant("page" as const), value }),
  fc.record({ kind: fc.constant("press" as const) }),
  fc.record({ kind: fc.constant("answer" as const), saved: fc.option(value, { nil: null }) }),
  fc.record({ kind: fc.constant("reset" as const) }),
);

describe("useFormSave", () => {
  it("keeps its rules in any order of edits, page changes, presses and answers", async () => {
    await fc.assert(fc.asyncProperty(value, fc.array(step, { maxLength: 24 }), async (start, steps) => {
      // A fresh form for each order.
      await act(async () => root.unmount());
      root = createRoot(host);
      await render(start);
      // The model: what the page holds, what the form took in, and the request on its way.
      let page = start, seen = start, base = start;
      let draft: string | null = null;
      let flight: { sent: string; answer: (saved: string | null) => void } | null = null;
      let saved: string | null = null;
      let requests = 0;
      for (const s of steps) {
        if (s.kind === "edit") {
          await act(async () => form.edit(s.value));
          if (!flight) draft = s.value;
        } else if (s.kind === "page") {
          page = s.value;
          await render(page);
          if (page !== seen) {
            seen = page;
            if (!flight) base = page;
          }
        } else if (s.kind === "press") {
          const sent = form.value;
          let answer: (saved: string | null) => void = () => undefined;
          const request = new Promise<string | null>((resolve) => { answer = resolve; });
          await act(async () => { void form.run(sent, () => { requests++; return request; }); });
          if (!flight) {
            flight = { sent, answer };
            saved = null;
          }
        } else if (s.kind === "answer" && flight) {
          const current = flight;
          flight = null;
          await act(async () => current.answer(s.saved));
          requests = 0;
          if (s.saved === null) base = seen;
          else {
            draft = null;
            base = saved = s.saved;
          }
        } else if (s.kind === "reset") {
          await act(async () => form.reset());
          if (!flight) {
            draft = null;
            base = seen;
          }
        }
        // One request at a time: a press while one is on its way sends nothing.
        expect(requests).toBe(flight ? 1 : 0);
        expect(form.busy).toBe(!!flight);
        expect(form.value).toBe(flight ? flight.sent : draft ?? base);
        expect(form.saved).toBe(saved);
        // "Saved." only next to the value the server saved.
        expect(form.showsSaved).toBe(!flight && saved !== null && form.value === saved);
      }
      if (flight) {
        const current = flight;
        await act(async () => current.answer(null));
      }
    }), { numRuns: 150 });
  });
});
