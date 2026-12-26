import { vi } from "vitest";
import { describePart } from "./two-book-cohort.cases";

vi.mock("@/lib/workbook-v2/checks/images", async (original) =>
  (await import("@/lib/workbook-v2/testing/skip-image-checks")).skipImageChecks(original));
vi.mock("server-only", () => ({}));

describePart(5);
