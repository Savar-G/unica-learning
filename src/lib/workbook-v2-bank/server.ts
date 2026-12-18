import "server-only";
import { adminClient } from "@/lib/supabase-admin";
import { supabaseBankStore } from "./supabase-store";
import type { BankStore } from "./types";

export function bankServerStore(): BankStore | null {
  const db = adminClient();
  return db ? supabaseBankStore(db) : null;
}
