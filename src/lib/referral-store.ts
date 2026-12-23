import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database";
import type { ReferralCommand, ReferralReply, ReferralStore } from "@/lib/referrals";

export function referralStore(db: SupabaseClient<Database>): ReferralStore {
  return {
    async command(command: ReferralCommand) {
      const { data, error } = await db.rpc("referral_command", { p_command: JSON.parse(JSON.stringify(command)) as Json });
      if (error) throw new Error(`Referral store: ${error.code}`);
      if (!data || typeof data !== "object" || Array.isArray(data) || typeof data.ok !== "boolean") throw new Error("Referral reply unreadable");
      return data as unknown as ReferralReply;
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
      const customers: string[] = [];
      for (let page = 0; page < 100; page++) {
        const { data: account, error: accountError } = await db.from("referral_accounts").select("id").eq("parent_id", parent).single();
        if (accountError) throw new Error("Referral account unreadable");
        const { data, error } = await db.from("referral_customers").select("customer").eq("account_id", account.id).order("customer").range(page * 100, page * 100 + 99);
        if (error) throw new Error(`Referral customers: ${error.code}`);
        customers.push(...data.map(c => c.customer));
        if (data.length < 100) return customers;
      }
      throw new Error("Referral customer list incomplete");
    },
    async payments(parent) {
      const account = await db.from("referral_accounts").select("id,first_invoice").eq("parent_id", parent).maybeSingle();
      if (account.error) throw new Error("Referral account unreadable");
      if (!account.data) return [];
      const released = await db.from("referral_operations").select("invoice").eq("parent_id", parent).eq("state", "absent");
      if (released.error) throw new Error(`Referral operations: ${released.error.code}`);
      const gone = new Set(released.data.map((o) => o.invoice)), first = account.data.first_invoice, payments = first ? [first] : [];
      for (let page = 0; page < 100; page++) {
        const { data, error } = await db.from("referral_invoice_risk").select("invoice").eq("account_id", account.data.id).order("invoice").range(page * 100, page * 100 + 99);
        if (error) throw new Error(`Referral payments: ${error.code}`);
        payments.push(...data.map((r) => r.invoice).filter((invoice) => invoice !== first && !gone.has(invoice)));
        if (data.length < 100) return payments;
      }
      throw new Error("Referral payment list incomplete");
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
  };
}
