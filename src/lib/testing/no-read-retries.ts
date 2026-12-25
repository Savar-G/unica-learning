type Supabase = typeof import("@supabase/supabase-js");

// External (postgrest-js): a failed read is sent again after 1, 2 and 4 real seconds, so a test of a failed read waits 7 s.
export async function noReadRetries(original: () => Promise<Supabase>): Promise<Supabase> {
  const real = await original();
  const createClient = ((url: string, key: string, options?: { db?: object }) =>
    real.createClient(url, key, { ...options, db: { retry: false, ...options?.db } } as never)) as typeof real.createClient;
  return { ...real, createClient };
}
