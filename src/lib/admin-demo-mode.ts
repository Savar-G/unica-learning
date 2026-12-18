export const DEMO_NOTE = "Demo data: made-up numbers for review. This is not the real site.";

export function demoAllowed(env: { NODE_ENV?: string; VERCEL_ENV?: string } = process.env): boolean {
  return env.NODE_ENV === "development" && env.VERCEL_ENV !== "production" && env.VERCEL_ENV !== "preview";
}

export function demoRequested(query: { demo?: string | string[] }, env?: { NODE_ENV?: string; VERCEL_ENV?: string }): boolean {
  return query.demo === "1" && demoAllowed(env);
}
