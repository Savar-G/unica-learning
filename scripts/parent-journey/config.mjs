// Synthetic values for the loopback parent-journey fixture. None of these reach a hosted service.
export const FIXTURE = Object.freeze({
  appOrigin: "http://127.0.0.1:34120",
  gatewayOrigin: "http://127.0.0.1:34121",
  ports: Object.freeze({ app: 34120, gateway: 34121, postgrest: 34122 }),
  publishableKey: "sb_publishable_parent_journey",
  secretKey: "sb_secret_parent_journey_local",
  mailKey: "re_parent_journey_local",
  // PostgREST needs at least 32 characters. This signs tokens for a database that lives for one run.
  jwtSecret: "parent-journey-loopback-fixture-signing-secret-only",
  sender: "mailer@example.invalid",
  founder: "founder@example.invalid",
  parents: Object.freeze(["journey.parent@example.invalid"]),
});

/** The fixture database, read when needed: a local run sets PARENT_JOURNEY_PGHOST to its socket directory. */
export const pgConfig = () => ({
  host: process.env.PARENT_JOURNEY_PGHOST ?? "127.0.0.1", port: 5432, user: "postgres", database: "postgres",
});
