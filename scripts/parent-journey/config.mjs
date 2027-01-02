const ports = Object.freeze({ app: 24120, gateway: 24121, postgrest: 24122 });

export const FIXTURE = Object.freeze({
  appOrigin: `http://127.0.0.1:${ports.app}`,
  gatewayOrigin: `http://127.0.0.1:${ports.gateway}`,
  ports,
  publishableKey: "sb_publishable_parent_journey",
  secretKey: "sb_secret_parent_journey_local",
  mailKey: "re_parent_journey_local",
  // External (PostgREST): PostgREST enforces a minimum 32-character JWT signing secret.
  jwtSecret: "parent-journey-loopback-fixture-signing-secret-only",
  sender: "mailer@example.invalid",
  founder: "founder@example.invalid",
  parents: Object.freeze(["journey.parent@example.invalid"]),
});

export const pgConfig = () => ({
  host: process.env.PARENT_JOURNEY_PGHOST ?? "127.0.0.1", port: 5432, user: "postgres", database: "postgres",
});
