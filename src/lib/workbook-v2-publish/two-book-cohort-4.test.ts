import { vi } from "vitest";
import { describeLevelSixPart } from "./level-six-cohort.cases";
import { describePart } from "./two-book-cohort.cases";

vi.mock("server-only", () => ({}));

if (process.env.COHORT_LEVEL6_BANK) describeLevelSixPart(4);
else describePart(4);
