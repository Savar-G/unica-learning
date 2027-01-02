import { freezeContract } from "./freeze-contract.fixtures";
import { it } from "vitest";
import { checkContentRules } from "./freeze-level-content-rules.fixtures";

freezeContract((makeStore) => {
  it("preserves source-content-v1 through app import, freeze and read", async () => {
    const { store } = makeStore();
    await checkContentRules(store, "fz2", "source-content-v1");
  }, 30_000);
});
