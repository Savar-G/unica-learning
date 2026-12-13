// A loopback stand-in for Supabase Auth, the PostgREST gateway and Resend, for the parent-journey fixture only.
// It serves synthetic addresses at example.invalid and refuses everything else. Mail is written to RUN/mail.jsonl.
import { createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { join } from "node:path";
import pg from "pg";
import { FIXTURE, pgConfig } from "./config.mjs";

const run = process.argv[2];
if (!run) throw Error("usage: gateway.mjs RUN_DIR");
const db = new pg.Pool({ ...pgConfig(), max: 4 });
const mailbox = join(run, "mail.jsonl");
const pending = new Map();
const refresh = new Map();
const messages = new Map();
const sessions = new Map();
const allowed = new Set([...FIXTURE.parents, FIXTURE.founder]);
const json = (res, status, data) => res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(data));
const authError = (res, status, code) => json(res, status, { code, error_code: code, msg: code });
const pack = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const jwt = claims => {
  const body = pack({ alg: "HS256", typ: "JWT" }) + "." + pack(claims);
  return body + "." + createHmac("sha256", FIXTURE.jwtSecret).update(body).digest("base64url");
};
const serviceToken = jwt({ role: "service_role", exp: 4102444800 });
const now = () => Math.floor(Date.now() / 1000);
const append = message => appendFileSync(mailbox, JSON.stringify({ at: new Date().toISOString(), ...message }) + "\n");
const one = async (text, values) => (await db.query(text, values)).rows[0]?.user ?? null;

const selectUser = `select json_build_object('id',id,'email',email,'aud','authenticated','role','authenticated',
  'email_confirmed_at',email_confirmed_at,'confirmed_at',email_confirmed_at,'created_at',created_at,'updated_at',updated_at,
  'app_metadata',raw_app_meta_data,'user_metadata',raw_user_meta_data) as user from auth.users`;
const byEmail = email => one(`${selectUser} where email = $1`, [email]);
const byId = id => one(`${selectUser} where id = $1::uuid`, [id]);
const verifyUser = email => one(`with saved as (
    insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data)
    values (gen_random_uuid(), $1, now(), '{"provider":"email","providers":["email"]}')
    on conflict (email) do update set email_confirmed_at = coalesce(auth.users.email_confirmed_at, excluded.email_confirmed_at),
      updated_at = now()
    returning *)
  ${selectUser.replace("from auth.users", "from saved")}`, [email]);

async function issue(user) {
  const iat = now();
  const exp = iat + 3600;
  const session_id = randomUUID();
  const access_token = jwt({ sub: user.id, email: user.email, aud: user.aud, role: user.role, iat, exp, aal: "aal1",
    session_id, amr: [{ method: "otp", timestamp: iat }] });
  const refresh_token = randomBytes(32).toString("base64url");
  await db.query("insert into auth.sessions (id, user_id) values ($1, $2)", [session_id, user.id]);
  sessions.set(access_token, { id: user.id, exp, refresh_token, session_id });
  refresh.set(refresh_token, access_token);
  return { access_token, refresh_token, token_type: "bearer", expires_in: 3600, expires_at: exp, user };
}
async function payload(req, max = 2_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw Error("fixture body limit");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || "{}");
}
async function dropSession(token) {
  const session = sessions.get(token);
  if (session) {
    refresh.delete(session.refresh_token);
    await db.query("delete from auth.sessions where id = $1", [session.session_id]);
  }
  sessions.delete(token);
}
function forward(req, res, url, credential) {
  if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return json(res, 405, { message: "method" });
  const headers = { ...req.headers };
  for (const key of ["host", "apikey", "authorization", "origin", "cookie", "x-forwarded-host", "connection"]) delete headers[key];
  if (credential) headers.authorization = "Bearer " + credential;
  const upstream = request({ hostname: "127.0.0.1", port: FIXTURE.ports.postgrest, method: req.method,
    path: url.pathname.slice("/rest/v1".length) + url.search, headers }, incoming => {
    const safe = { ...incoming.headers };
    for (const name of Object.keys(safe)) if (name.startsWith("access-control-")) delete safe[name];
    res.writeHead(incoming.statusCode, safe);
    incoming.pipe(res);
  });
  upstream.on("error", error => {
    console.error("postgrest", req.method, url.pathname, error.message);
    if (!res.headersSent) json(res, 502, { message: "local PostgREST unavailable" });
    else res.destroy();
  });
  req.pipe(upstream);
}

const host = `127.0.0.1:${FIXTURE.ports.gateway}`;
const server = createServer(async (req, res) => {
  try {
    if (req.headers.host !== host) return json(res, 421, { message: "local Host required" });
    const origin = req.headers.origin;
    if (origin && origin !== FIXTURE.appOrigin) return json(res, 403, { message: "local app origin required" });
    if (origin) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "Origin");
      res.setHeader("access-control-allow-methods", "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS");
      res.setHeader("access-control-allow-headers", "authorization,apikey,content-type,x-client-info,x-supabase-api-version,prefer,range,range-unit,accept-profile,content-profile");
      res.setHeader("access-control-expose-headers", "content-range,location");
    }
    const url = new URL(req.url, `http://${host}`);
    const path = url.pathname;
    const token = req.headers.authorization?.replace(/^Bearer /i, "");
    const service = !origin && req.headers.apikey === FIXTURE.secretKey && token === FIXTURE.secretKey;
    const browser = req.headers.apikey === FIXTURE.publishableKey;
    const session = browser && sessions.get(token);
    const valid = session && session.exp > now();
    if (req.method === "OPTIONS" && origin && /^\/(auth|rest)\/v1\//.test(path)) return res.writeHead(204).end();
    if (req.method === "GET" && path === "/fixture/health") return json(res, 200, { ok: true });
    if (req.method === "POST" && path === "/fixture/mail") {
      if (origin || token !== FIXTURE.mailKey) return json(res, 403, { message: "local mail credential required" });
      const body = await payload(req);
      const to = Array.isArray(body.to) ? body.to : [body.to];
      if (to.length !== 1 || !allowed.has(to[0]) || typeof body.subject !== "string"
        || !String(body.from).endsWith(`<${FIXTURE.sender}>`) && body.from !== FIXTURE.sender) {
        return json(res, 422, { message: "fixture mail rejected recipient or sender" });
      }
      const idem = req.headers["idempotency-key"];
      const fingerprint = JSON.stringify(body);
      if (idem && messages.has(idem)) {
        const prior = messages.get(idem);
        return prior.fingerprint === fingerprint ? json(res, 200, { id: prior.id }) : json(res, 409, { message: "idempotency payload mismatch" });
      }
      const id = randomUUID();
      append({ kind: to[0] === FIXTURE.founder ? "founder" : "parent", id, idempotencyKey: idem ?? null, ...body, to });
      if (idem) messages.set(idem, { id, fingerprint });
      return json(res, 200, { id });
    }
    if (path.startsWith("/rest/v1/")) {
      if (!service && !browser) return json(res, 401, { message: "fixture API key required" });
      if (browser && token && token !== FIXTURE.publishableKey && !valid) return json(res, 401, { message: "fixture session invalid" });
      return forward(req, res, url, service ? serviceToken : valid ? token : null);
    }
    if (!path.startsWith("/auth/v1/")) return json(res, 404, { message: "unsupported fixture endpoint" });
    res.setHeader("x-supabase-api-version", "2024-01-01");
    if (service && req.method === "GET" && /^\/auth\/v1\/admin\/users\/[0-9a-f-]{36}$/.test(path)) {
      const user = await byId(path.split("/").at(-1));
      return user && allowed.has(user.email) ? json(res, 200, { user }) : authError(res, 404, "user_not_found");
    }
    if (!browser) return authError(res, 401, "bad_jwt");
    if (path === "/auth/v1/.well-known/jwks.json" && req.method === "GET") return json(res, 200, { keys: [] });
    if (path === "/auth/v1/user" && req.method === "GET") {
      const user = valid && await byId(session.id);
      return user && allowed.has(user.email) ? json(res, 200, user) : authError(res, 401, "bad_jwt");
    }
    if (path === "/auth/v1/logout" && req.method === "POST" && valid) {
      await dropSession(token);
      return res.writeHead(204).end();
    }
    if (path === "/auth/v1/token" && req.method === "POST" && url.searchParams.get("grant_type") === "refresh_token") {
      const body = await payload(req, 8192);
      const previous = refresh.get(body.refresh_token);
      const user = previous && await byId(sessions.get(previous).id);
      if (!user) return authError(res, 400, "refresh_token_not_found");
      await dropSession(previous);
      return json(res, 200, await issue(user));
    }
    if (req.method !== "POST" || !["/auth/v1/otp", "/auth/v1/verify"].includes(path)) return authError(res, 404, "fixture_unsupported");
    const body = await payload(req, 8192);
    const email = typeof body.email === "string" && body.email.trim().toLowerCase();
    if (!FIXTURE.parents.includes(email)) return authError(res, 400, "email_address_invalid");
    if (path.endsWith("/otp")) {
      const redirect = url.searchParams.get("redirect_to");
      if (redirect && new URL(redirect).origin !== FIXTURE.appOrigin) return authError(res, 400, "redirect_invalid");
      const existing = (await byEmail(email))?.email_confirmed_at;
      if (!existing && body.create_user === false) return authError(res, 400, "signup_disabled");
      const otp = String(randomInt(0, 1_000_000)).padStart(6, "0");
      pending.set(email, { otp, exp: now() + 600, tries: 0 });
      append({ kind: "otp", to: [email], otp });
      return json(res, 200, {});
    }
    const challenge = pending.get(email);
    if (!challenge || challenge.exp <= now() || ++challenge.tries > 5 || challenge.otp !== body.token
      || !["email", "magiclink", "signup"].includes(body.type)) return authError(res, 403, "otp_expired");
    pending.delete(email);
    return json(res, 200, await issue(await verifyUser(email)));
  } catch (error) {
    console.error("gateway", req.method, req.url, error.message);
    if (!res.headersSent) json(res, 500, { message: "fixture contract failure" });
    else res.destroy();
  }
});
// Keep sockets open longer than the clients' idle pools, so a reused connection is never closed under a request.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 0;
server.listen(FIXTURE.ports.gateway, "127.0.0.1", () => console.log(`fixture gateway on ${host}`));
const stop = () => { server.close(); void db.end(); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
