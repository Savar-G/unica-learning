import { describe, expect, it } from "vitest";
import { BANKS, RESPONSE_MAX, fillTemplate } from "@/lib/assessment";

const SEEDS = Array.from({ length: 400 }, (_, i) => i * 7919 + 3);

describe.each(Object.entries(BANKS))("the grades %s bank", (_, bank) => {
  it("gives only choices the answers table can store", () => {
    const tooLong = new Map<string, string>();
    for (const template of bank) {
      if (template.format !== "choice") continue;
      for (const seed of SEEDS) {
        for (const choice of fillTemplate(template, seed).choices ?? []) {
          if (choice.length > RESPONSE_MAX && !tooLong.has(template.id)) tooLong.set(template.id, choice);
        }
      }
    }
    expect(Object.fromEntries(tooLong)).toEqual({});
  });
});
