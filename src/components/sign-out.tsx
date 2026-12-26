"use client";

import { useRouter } from "next/navigation";
import { mayActAsParent } from "@/components/desk-guard";
import { browserClient } from "@/lib/supabase-browser";

export function SignOut() {
  const router = useRouter();
  return (
    <button className="acct-link" type="button" onClick={async () => {
      if (!(await mayActAsParent())) return;
      await browserClient().auth.signOut();
      router.replace("/sign-in");
    }}>
      Sign out
    </button>
  );
}
