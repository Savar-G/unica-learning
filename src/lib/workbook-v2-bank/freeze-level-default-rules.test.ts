import { freezeContract } from "./freeze-contract.fixtures";
import { it } from "vitest";
import { checkContentRules } from "./freeze-level-content-rules.fixtures";

freezeContract((makeStore) => {
  it("keeps implicit content rules unset through app import, freeze and read", async () => {
    const { store } = makeStore();
    await checkContentRules(store, "fz1", undefined);
  }, 30_000);
});
