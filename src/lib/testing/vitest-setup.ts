import { vi } from "vitest";

// External (postgrest-js): a failed read is retried after 1, 2 and 4 real seconds, so one test of a failed read waits 7 s.
vi.mock("@supabase/supabase-js", async (original) => {
  const real = await original<typeof import("@supabase/supabase-js")>();
  const createClient = ((url: string, key: string, options?: { db?: object }) =>
    real.createClient(url, key, { ...options, db: { retry: false, ...options?.db } } as never)) as typeof real.createClient;
  return { ...real, createClient };
});
