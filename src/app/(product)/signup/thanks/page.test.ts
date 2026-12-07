import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import SignupThanksPage from "./page";

const account = vi.hoisted(() => ({
  eq: vi.fn(),
  lookup: vi.fn(),
}));
vi.mock("@/lib/supabase-auth", () => ({
  parentId: async () => "fixture-parent",
  sessionClient: async () => ({
    from: (table: string) => {
      if (table !== "parents") throw new Error(`Unexpected table: ${table}`);
      return {
        select: (columns: string) => {
          if (columns !== "created_at,source") throw new Error(`Unexpected columns: ${columns}`);
          return {
            eq: (...args: unknown[]) => {
              account.eq(...args);
              return { maybeSingle: account.lookup };
            },
          };
        },
      };
    },
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it.each([
  { source: { signup_promo_code: "STMATTHEWS" }, showsDiscount: true },
  { source: { utm_source: "STMATTHEWS" }, showsDiscount: false },
  { source: {}, showsDiscount: false },
])("renders the discount only from the signed-in family's saved code ($showsDiscount)", async ({ source, showsDiscount }) => {
  vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-08T00:00:00Z");
  account.lookup.mockResolvedValue({ data: { created_at: "2026-12-08T00:00:01Z", source }, error: null });
  const html = renderToStaticMarkup(await SignupThanksPage());
  expect(account.eq).toHaveBeenCalledExactlyOnceWith("id", "fixture-parent");
  expect(html.includes("discount is saved: 50% off your first month.")).toBe(showsDiscount);
});
