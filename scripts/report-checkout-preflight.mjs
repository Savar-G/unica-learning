// Before the R7 migration, a saved card has no checkout_version. Compare the
// saved-card population with live Stripe using reads only. Never print rows,
// provider errors, metadata, credentials, or identifiers.
import { createClient } from "@supabase/supabase-js";
import Stripe from "stripe";

function isServiceCredential(key) {
  if (key?.startsWith("sb_secret_")) return true;
  try {
    const payload = key?.split(".")[1];
    return payload && JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).role === "service_role";
  } catch {
    return false;
  }
}

const { SUPABASE_URL, SUPABASE_SECRET_KEY, STRIPE_SECRET_KEY } = process.env;
if (!SUPABASE_URL || !isServiceCredential(SUPABASE_SECRET_KEY) || !/^(rk|sk)_live_/.test(STRIPE_SECRET_KEY ?? "")) {
  console.error("Preflight needs the hosted Supabase URL and service credential, and a live Stripe key with Customers and Checkout Sessions read access.");
  process.exit(2);
}

let db;
let stripe;
try {
  db = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  stripe = new Stripe(STRIPE_SECRET_KEY, { timeout: 10_000, maxNetworkRetries: 1 });
} catch {
  console.error("Preflight could not initialize the read clients.");
  process.exit(2);
}
const counts = { candidates: 0, legacyV2Evidence: 0, stripeUnverified: 0, databaseReadFailed: false };
const pageSize = 100;
let after = null;

async function scan() {
  while (true) {
    const page = db.from("card_setups").select("id,stripe_customer_id")
      .not("card_saved_at", "is", null).not("stripe_customer_id", "is", null).order("id").limit(pageSize);
    const { data, error } = await (after ? page.gt("id", after) : page).abortSignal(AbortSignal.timeout(10_000));
    if (error || !data) throw new Error("Database read failed");

    for (const card of data) {
      counts.candidates++;
      try {
        const customer = await stripe.customers.retrieve(card.stripe_customer_id);
        if (customer.deleted) {
          counts.stripeUnverified++;
          continue;
        }
        if (customer.metadata.v2_attempt_id) {
          counts.legacyV2Evidence++;
          continue;
        }
        // Customer metadata can be replaced by a subsequent checkout. Look
        // for a matching completed v2 setup before treating this row as clear.
        for await (const session of stripe.checkout.sessions.list({ customer: card.stripe_customer_id, limit: 100 })) {
          if (session.mode === "setup" && session.status === "complete" && session.metadata?.source === "report"
            && session.metadata.v2_attempt_id && session.metadata.ref === card.id && session.client_reference_id === card.id) {
            counts.legacyV2Evidence++;
            break;
          }
        }
      } catch {
        counts.stripeUnverified++;
      }
    }

    if (data.length < pageSize) return;
    after = data[data.length - 1].id;
  }
}

try {
  await scan();
} catch {
  counts.databaseReadFailed = true;
}
console.log(JSON.stringify(counts));
if (counts.legacyV2Evidence || counts.stripeUnverified || counts.databaseReadFailed) process.exitCode = 2;
