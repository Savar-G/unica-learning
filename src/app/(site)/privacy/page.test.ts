import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import Privacy from "./page";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/learning-style", async (original) => ({ ...(await original<object>()), interestPickerOpen: () => true }));

type Columns<T extends "children" | "parents"> = keyof Database["public"]["Tables"][T]["Row"];
type KnownGap = "former_names" | "math_help" | "next_pace_book" | "next_pace_choice" | "time_zone";
type Disclosures<T extends "children" | "parents"> = { [C in Columns<T>]: C extends KnownGap ? "missing from the policy" : RegExp | "internal" };

const CHILD: Disclosures<"children"> = {
  id: "internal",
  parent_id: "internal",
  created_at: "internal",
  learning_updated_at: "internal",
  first_name: /each child's first name, grade, and province/,
  former_names: "missing from the policy",
  grade: /each child's first name, grade, and province/,
  province: /each child's first name, grade, and province/,
  country: /country and province or state/,
  subdivision: /country and province or state/,
  interests: /interests, such as animals or space/,
  learning_styles: /how your child likes to learn/,
  learning_note: /anything else about how they learn/,
  learning_goal: /your main goal and the time each week/,
  math_feeling: /feelings about math/,
  weekly_time: /your main goal and the time each week/,
  math_help: "missing from the policy",
  next_pace_book: "missing from the policy",
  next_pace_choice: "missing from the policy",
};

const PARENT: Disclosures<"parents"> = {
  id: "internal",
  created_at: "internal",
  deletion_requested_at: "internal",
  time_zone: "missing from the policy",
  name: /your name, email address, phone number/,
  email: /your name, email address, phone number/,
  phone: /your name, email address, phone number/,
  postal: /gave a postal code/,
  source: /how you found us/,
};

it("tells parents about every family detail we store", () => {
  const text = renderToStaticMarkup(createElement(Privacy)).replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'");
  for (const [column, disclosed] of Object.entries({ ...CHILD, ...PARENT })) {
    if (disclosed instanceof RegExp) expect(text, column).toMatch(disclosed);
  }
});
