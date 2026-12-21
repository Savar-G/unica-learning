import { vi } from "vitest";
import { describePart } from "./two-book-cohort.cases";

vi.mock("server-only", () => ({}));

describePart(6);
