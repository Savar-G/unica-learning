import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database";
import type { ReferralCommand, ReferralInvoice, ReferralReply, ReferralReservation, ReferralStore } from "@/lib/referrals";

async function everyRow<T>(what: string, load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < 100; page++) {
    const { data, error } = await load(page * 100, page * 100 + 99);
    if (error || !data) throw new Error(`${what}: ${error?.code ?? "unreadable"}`);
    rows.push(...data);
    if (data.length < 100) return rows;
  }
  throw new Error(`${what}: list incomplete`);
}

const EVERY_CUSTOMER_KEPT_SINCE = Date.parse("2026-12-01T00:00:00Z");

export function referralStore(db: SupabaseClient<Database>): ReferralStore {
  return {
    async command(command: ReferralCommand) {
      const { data, error } = await db.rpc("referral_command", { p_command: JSON.parse(JSON.stringify(command)) as Json });
      if (error) throw new Error(`Referral store: ${error.code}`);
      if (!data || typeof data !== "object" || Array.isArray(data) || typeof data.ok !== "boolean") throw new Error("Referral reply unreadable");
      return data as unknown as ReferralReply;
    },
    async saved(parent) {
      const { data, error } = await db.from("parents").select(`created_at,
        referral_accounts!referral_accounts_parent_id_fkey(had_paid,referrer,history_complete,referral_customers(customer)),
        card_setups!card_setups_parent_id_fkey(stripe_customer_id),
        referral_operations!referral_operations_parent_id_fkey(id)`).eq("id", parent).neq("referral_operations.state", "used").single();
      if (error) throw new Error(`Referral saved state: ${error.code}`);
      const account = data.referral_accounts;
      return {
        codeClosed: !!account && (account.had_paid || account.referrer !== null),
        noCustomer: !account?.referral_customers.length && data.card_setups.every((c) => c.stripe_customer_id === null)
          && (!!account?.history_complete || Date.parse(data.created_at) >= EVERY_CUSTOMER_KEPT_SINCE),
        unsettled: data.referral_operations.length > 0,
      };
    },
    async owner(customer) {
      const { data, error } = await db.from("card_setups").select("parent_id,child_id,stripe_customer_id").eq("stripe_customer_id", customer).maybeSingle();
      if (error) throw new Error(`Referral owner: ${error.code}`);
      if (data) return { parent: data.parent_id, child: data.child_id, customer };
      const retained = await db.from("referral_customers").select("account_id,child_id").eq("customer",customer).maybeSingle();
      if (retained.error) throw new Error("Referral retained customer unreadable");
      if (!retained.data) return null;
      const account = await db.from("referral_accounts").select("parent_id").eq("id",retained.data.account_id).maybeSingle();
      if (account.error) throw new Error("Referral retained owner unreadable");
      return account.data?.parent_id ? { parent: account.data.parent_id, child: retained.data.child_id, customer } : null;
    },
    async customers(parent) {
      const bound = await this.command({ action: "overview", parent });
      if (!bound.ok) throw new Error("Referral family unavailable");
      const { data: account, error } = await db.from("referral_accounts").select("id").eq("parent_id", parent).single();
      if (error) throw new Error("Referral account unreadable");
      return (await everyRow("Referral customers", (from, to) => db.from("referral_customers").select("customer").eq("account_id", account.id).order("customer").range(from, to))).map((c) => c.customer);
    },
    async known(by) {
      const accounts = db.from("referral_accounts").select("id,parent_id,first_invoice,first_paid_at,first_payment_at");
      const { data: account, error } = await ("parent" in by ? accounts.eq("parent_id", by.parent) : accounts.eq("first_invoice", by.first)).maybeSingle();
      if (error) throw new Error("Referral account unreadable");
      if (!account) return { first: null, firstPaidAt: null, firstPaymentAt: null, receipts: [], risks: new Map(), operations: [] };
      const { id, parent_id: parent } = account;
      const risks = await everyRow("Referral payments", (from, to) => db.from("referral_invoice_risk").select("invoice,risk").eq("account_id", id).order("invoice").range(from, to));
      const operations = parent ? await everyRow("Referral operations", (from, to) => db.from("referral_operations").select("invoice,start_key,state").eq("parent_id", parent).order("id").range(from, to)) : [];
      const receipts = "parent" in by ? await db.rpc("assessment_receipt_invoices", { p_parent: by.parent }) : { data: [], error: null };
      if (receipts.error || !receipts.data) throw new Error("Referral receipts unreadable");
      return { first: account.first_invoice, firstPaidAt: account.first_paid_at, firstPaymentAt: account.first_payment_at, receipts: receipts.data, risks: new Map(risks.map((r) => [r.invoice, r.risk as ReferralInvoice["risk"]])),
        operations: operations.map((o) => ({ invoice: o.invoice, startKey: o.start_key, state: o.state as ReferralReservation["state"] })) };
    },
    async earliest(parent, invoices) {
      for (const invoice of invoices) {
        const kept = await this.command({ action: "risk", parent, invoice, risk: "clear", readOrder: 0 });
        if (!kept.ok) throw new Error("Referral payment order unavailable");
      }
      const { data, error } = await db.from("referral_invoice_risk").select("invoice").in("invoice", invoices).order("invoice").limit(1).single();
      if (error) throw new Error(`Referral payment order: ${error.code}`);
      return data.invoice;
    },
    async readOrder() {
      const { data, error } = await db.rpc("referral_next_read");
      if (error || typeof data !== "number" || !Number.isSafeInteger(data)) throw new Error("Referral read order unavailable");
      return data;
    },
    async idle(customers, checkedSince) {
      const { data, error } = await db.from("referral_customers").select(`customer,checked_at,family:referral_accounts!inner(referrer,first_invoice,
        moved:referral_corrections!referral_corrections_before_id_fkey(applied_at),
        got:referral_rewards!referral_rewards_account_id_fkey(started_at,referral_entitlements(child_id,used_at,referral_operations(state))),
        gave:referral_rewards!referral_rewards_source_id_fkey(started_at,referral_entitlements(child_id,used_at,referral_operations(state))))`)
        .in("customer", customers).gte("checked_at", new Date(checkedSince).toISOString());
      if (error) throw new Error(`Referral last checks: ${error.code}`);
      const moved = (c: typeof data[number]) => c.family.moved.some((m) => m.applied_at && Date.parse(m.applied_at) >= Date.parse(c.checked_at));
      return new Map(data.filter((c) => !moved(c)).filter(({ family }) => !(family.referrer && !family.first_invoice) && ![...family.got, ...family.gave].some((reward) => !reward.started_at
        || reward.referral_entitlements.some((e) => (e.child_id !== null && !e.used_at) || e.referral_operations.some((o) => o.state === "reserved" || o.state === "applied")))).map((c) => [c.customer, Date.parse(c.checked_at)]));
    },
  };
}
